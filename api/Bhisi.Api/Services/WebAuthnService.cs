using System;
using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Bhisi.Api.Services
{
    public interface IWebAuthnService
    {
        string IssueChallenge(string purpose, int? userId, string rpId);
        (bool IsValid, string? Error, uint SignCount) VerifyRegistration(
            string expectedChallengeKey,
            int expectedUserId,
            string expectedRpId,
            string clientDataJsonBase64Url,
            string authenticatorDataBase64Url,
            string publicKeySpkiBase64Url,
            int publicKeyAlgorithm);
        (bool IsValid, string? Error, uint NewSignCount) VerifyAssertion(
            string expectedChallengeKey,
            string expectedRpId,
            string storedPublicKeySpkiBase64,
            int storedAlgorithm,
            uint storedSignCount,
            string clientDataJsonBase64Url,
            string authenticatorDataBase64Url,
            string signatureBase64Url);
        string ResolveRpId(string? requestHost, string? originHeader);
    }

    public class WebAuthnService : IWebAuthnService
    {
        private sealed class ChallengeEntry
        {
            public string ChallengeBase64Url { get; init; } = string.Empty;
            public string Purpose { get; init; } = string.Empty; // "register" | "login"
            public int? UserId { get; init; }
            public string RpId { get; init; } = string.Empty;
            public DateTime ExpiresAtUtc { get; init; }
        }

        private readonly ConcurrentDictionary<string, ChallengeEntry> _challenges = new();
        private static readonly TimeSpan ChallengeTtl = TimeSpan.FromMinutes(3);

        public string ResolveRpId(string? requestHost, string? originHeader)
        {
            if (!string.IsNullOrWhiteSpace(originHeader) && Uri.TryCreate(originHeader, UriKind.Absolute, out var originUri))
            {
                return originUri.Host.ToLowerInvariant();
            }

            if (!string.IsNullOrWhiteSpace(requestHost))
            {
                var hostOnly = requestHost.Split(':')[0].Trim().ToLowerInvariant();
                if (!string.IsNullOrEmpty(hostOnly))
                {
                    return hostOnly;
                }
            }

            return "localhost";
        }

        public string IssueChallenge(string purpose, int? userId, string rpId)
        {
            PurgeExpiredChallenges();

            var bytes = RandomNumberGenerator.GetBytes(32);
            var challenge = Base64UrlEncode(bytes);
            _challenges[challenge] = new ChallengeEntry
            {
                ChallengeBase64Url = challenge,
                Purpose = purpose,
                UserId = userId,
                RpId = rpId.ToLowerInvariant(),
                ExpiresAtUtc = DateTime.UtcNow.Add(ChallengeTtl)
            };
            return challenge;
        }

        public (bool IsValid, string? Error, uint SignCount) VerifyRegistration(
            string expectedChallengeKey,
            int expectedUserId,
            string expectedRpId,
            string clientDataJsonBase64Url,
            string authenticatorDataBase64Url,
            string publicKeySpkiBase64Url,
            int publicKeyAlgorithm)
        {
            if (!ConsumeChallenge(expectedChallengeKey, "register", expectedUserId, out var entry, out var challengeErr))
            {
                return (false, challengeErr, 0);
            }

            byte[] clientDataBytes;
            byte[] authDataBytes;
            byte[] spkiBytes;
            try
            {
                clientDataBytes = Base64UrlDecode(clientDataJsonBase64Url);
                authDataBytes = Base64UrlDecode(authenticatorDataBase64Url);
                spkiBytes = Base64UrlDecode(publicKeySpkiBase64Url);
            }
            catch
            {
                return (false, "अवैध बायोमेट्रिक डेटा स्वरूप (Invalid Base64URL).", 0);
            }

            var rpIdToCheck = string.IsNullOrWhiteSpace(expectedRpId) ? entry!.RpId : expectedRpId.ToLowerInvariant();

            if (!ValidateClientData(clientDataBytes, "webauthn.create", entry!.ChallengeBase64Url, rpIdToCheck, out var cdErr))
            {
                return (false, cdErr, 0);
            }

            if (!ValidateAuthenticatorData(authDataBytes, rpIdToCheck, out uint signCount, out var adErr))
            {
                return (false, adErr, 0);
            }

            // Validate SPKI public key bytes can actually be imported
            if (!ValidatePublicKeyBytes(spkiBytes, publicKeyAlgorithm, out var keyErr))
            {
                return (false, keyErr, 0);
            }

            return (true, null, signCount);
        }

        public (bool IsValid, string? Error, uint NewSignCount) VerifyAssertion(
            string expectedChallengeKey,
            string expectedRpId,
            string storedPublicKeySpkiBase64,
            int storedAlgorithm,
            uint storedSignCount,
            string clientDataJsonBase64Url,
            string authenticatorDataBase64Url,
            string signatureBase64Url)
        {
            if (!ConsumeChallenge(expectedChallengeKey, "login", null, out var entry, out var challengeErr))
            {
                return (false, challengeErr, storedSignCount);
            }

            byte[] clientDataBytes;
            byte[] authDataBytes;
            byte[] signatureBytes;
            byte[] spkiBytes;
            try
            {
                clientDataBytes = Base64UrlDecode(clientDataJsonBase64Url);
                authDataBytes = Base64UrlDecode(authenticatorDataBase64Url);
                signatureBytes = Base64UrlDecode(signatureBase64Url);
                spkiBytes = Base64UrlDecode(storedPublicKeySpkiBase64);
            }
            catch
            {
                return (false, "अवैध फिंगरप्रिंट पडताळणी डेटा.", storedSignCount);
            }

            var rpIdToCheck = string.IsNullOrWhiteSpace(expectedRpId) ? entry!.RpId : expectedRpId.ToLowerInvariant();

            if (!ValidateClientData(clientDataBytes, "webauthn.get", entry!.ChallengeBase64Url, rpIdToCheck, out var cdErr))
            {
                return (false, cdErr, storedSignCount);
            }

            if (!ValidateAuthenticatorData(authDataBytes, rpIdToCheck, out uint newSignCount, out var adErr))
            {
                return (false, adErr, storedSignCount);
            }

            // Replay / Cloned Authenticator Check
            if (storedSignCount > 0 && newSignCount > 0 && newSignCount <= storedSignCount)
            {
                return (false, "सुरक्षा सूचना: फिंगरप्रिंट डिव्हाइस काउंटर जुळले नाही (Replay/Clone block). कृपया पासवर्डने लॉगिन करा.", storedSignCount);
            }

            // Verify cryptographic signature over (authenticatorData || SHA256(clientDataJSON))
            var clientDataHash = SHA256.HashData(clientDataBytes);
            var signedPayload = new byte[authDataBytes.Length + clientDataHash.Length];
            Buffer.BlockCopy(authDataBytes, 0, signedPayload, 0, authDataBytes.Length);
            Buffer.BlockCopy(clientDataHash, 0, signedPayload, authDataBytes.Length, clientDataHash.Length);

            bool sigValid = false;
            try
            {
                if (storedAlgorithm == -7)
                {
                    using var ecdsa = ECDsa.Create();
                    ecdsa.ImportSubjectPublicKeyInfo(spkiBytes, out _);
                    sigValid = ecdsa.VerifyData(signedPayload, signatureBytes, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
                }
                else if (storedAlgorithm == -257)
                {
                    using var rsa = RSA.Create();
                    rsa.ImportSubjectPublicKeyInfo(spkiBytes, out _);
                    sigValid = rsa.VerifyData(signedPayload, signatureBytes, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
                }
                else
                {
                    return (false, $"असमर्थित पब्लिक की अल्गोरिदम ({storedAlgorithm}).", storedSignCount);
                }
            }
            catch
            {
                sigValid = false;
            }

            if (!sigValid)
            {
                return (false, "फिंगरप्रिंट स्वाक्षरी पडताळणी अयशस्वी झाली (Invalid biometric signature).", storedSignCount);
            }

            return (true, null, Math.Max(newSignCount, storedSignCount));
        }

        private bool ConsumeChallenge(string challengeKey, string expectedPurpose, int? expectedUserId, out ChallengeEntry? entry, out string? error)
        {
            entry = null;
            error = null;
            if (string.IsNullOrWhiteSpace(challengeKey))
            {
                error = "फिंगरप्रिंट चॅलेंज सापडले नाही. कृपया पुन्हा प्रयत्न करा.";
                return false;
            }

            if (!_challenges.TryRemove(challengeKey.Trim(), out entry))
            {
                error = "फिंगरप्रिंट सेशन कालबाह्य झाले किंवा आधीच वापरले गेले आहे. कृपया पुन्हा प्रयत्न करा.";
                return false;
            }

            if (entry.ExpiresAtUtc < DateTime.UtcNow)
            {
                error = "फिंगरप्रिंट पडताळणीची वेळ संपली आहे. कृपया पुन्हा प्रयत्न करा.";
                return false;
            }

            if (!string.Equals(entry.Purpose, expectedPurpose, StringComparison.Ordinal))
            {
                error = "अवैध फिंगरप्रिंट विनंती प्रकार.";
                return false;
            }

            if (expectedUserId.HasValue && entry.UserId != expectedUserId.Value)
            {
                error = "फिंगरप्रिंट युजर संदर्भ जुळला नाही.";
                return false;
            }

            return true;
        }

        private static bool ValidateClientData(byte[] clientDataBytes, string expectedType, string expectedChallenge, string expectedRpId, out string? error)
        {
            error = null;
            try
            {
                using var doc = JsonDocument.Parse(clientDataBytes);
                var root = doc.RootElement;
                var type = root.TryGetProperty("type", out var tEl) ? tEl.GetString() : null;
                var challenge = root.TryGetProperty("challenge", out var cEl) ? cEl.GetString() : null;
                var origin = root.TryGetProperty("origin", out var oEl) ? oEl.GetString() : null;

                if (!string.Equals(type, expectedType, StringComparison.Ordinal))
                {
                    error = "अवैध WebAuthn प्रकार (ClientData type mismatch).";
                    return false;
                }

                if (!string.Equals(challenge, expectedChallenge, StringComparison.Ordinal))
                {
                    error = "फिंगरप्रिंट चॅलेंज जुळले नाही (Challenge mismatch).";
                    return false;
                }

                if (string.IsNullOrWhiteSpace(origin) || !Uri.TryCreate(origin, UriKind.Absolute, out var originUri))
                {
                    error = "अवैध Origin.";
                    return false;
                }

                var isLocal = originUri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase) || originUri.Host == "127.0.0.1";
                if (!isLocal && !originUri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase))
                {
                    error = "फिंगरप्रिंट लॉगिनसाठी सुरक्षित HTTPS कनेक्शन आवश्यक आहे.";
                    return false;
                }

                var originHost = originUri.Host.ToLowerInvariant();
                if (!originHost.Equals(expectedRpId, StringComparison.OrdinalIgnoreCase) &&
                    !originHost.EndsWith("." + expectedRpId, StringComparison.OrdinalIgnoreCase))
                {
                    error = $"डोमेन जुळला नाही (Origin: {originHost}, Expected: {expectedRpId}).";
                    return false;
                }

                return true;
            }
            catch
            {
                error = "ClientDataJSON वाचताना त्रुटी आली.";
                return false;
            }
        }

        private static bool ValidateAuthenticatorData(byte[] authDataBytes, string expectedRpId, out uint signCount, out string? error)
        {
            signCount = 0;
            error = null;

            if (authDataBytes.Length < 37)
            {
                error = "अपूर्ण Authenticator डेटा.";
                return false;
            }

            var expectedRpHash = SHA256.HashData(Encoding.UTF8.GetBytes(expectedRpId.ToLowerInvariant()));
            if (!authDataBytes.AsSpan(0, 32).SequenceEqual(expectedRpHash))
            {
                error = "डोमेन हॅश (RP ID) जुळला नाही.";
                return false;
            }

            byte flags = authDataBytes[32];
            bool userPresent = (flags & 0x01) != 0;
            if (!userPresent)
            {
                error = "वापरकर्त्याची फिंगरप्रिंट उपस्थिती पडताळली गेली नाही (UP flag missing).";
                return false;
            }

            signCount = BinaryPrimitives.ReadUInt32BigEndian(authDataBytes.AsSpan(33, 4));
            return true;
        }

        private static bool ValidatePublicKeyBytes(byte[] spkiBytes, int algorithm, out string? error)
        {
            error = null;
            try
            {
                if (algorithm == -7)
                {
                    using var ecdsa = ECDsa.Create();
                    ecdsa.ImportSubjectPublicKeyInfo(spkiBytes, out _);
                    return true;
                }
                if (algorithm == -257)
                {
                    using var rsa = RSA.Create();
                    rsa.ImportSubjectPublicKeyInfo(spkiBytes, out _);
                    return true;
                }
                error = $"असमर्थित फिंगरप्रिंट की अल्गोरिदम ({algorithm}). कृपया Chrome/Edge अपडेट करा.";
                return false;
            }
            catch
            {
                error = "बायोमेट्रिक पब्लिक की अवैध आहे.";
                return false;
            }
        }

        private void PurgeExpiredChallenges()
        {
            var now = DateTime.UtcNow;
            foreach (var kv in _challenges)
            {
                if (kv.Value.ExpiresAtUtc < now)
                {
                    _challenges.TryRemove(kv.Key, out _);
                }
            }
        }

        public static string Base64UrlEncode(byte[] bytes)
        {
            return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        }

        public static byte[] Base64UrlDecode(string input)
        {
            var padded = input.Replace('-', '+').Replace('_', '/');
            switch (padded.Length % 4)
            {
                case 2: padded += "=="; break;
                case 3: padded += "="; break;
            }
            return Convert.FromBase64String(padded);
        }
    }
}
