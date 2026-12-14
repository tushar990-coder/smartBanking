using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class BiometricAuthTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"BiometricAuth_{Guid.NewGuid():N}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static IConfiguration CreateConfig()
        {
            return new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Jwt:Key"] = "SuperSecretSmartBankingTestJwtKey_2026_64CharsLong_BiometricTest!!",
                    ["Jwt:Issuer"] = "SmartBanking",
                    ["Jwt:Audience"] = "SmartBankingUsers"
                })
                .Build();
        }

        private static void AttachHttpContext(ControllerBase controller, string origin, int? authenticatedUserId = null, string role = "Admin")
        {
            var httpContext = new DefaultHttpContext();
            httpContext.Request.Headers["Origin"] = origin;
            httpContext.Request.Host = new HostString(new Uri(origin).Host);

            if (authenticatedUserId.HasValue)
            {
                var claims = new List<Claim>
                {
                    new Claim(ClaimTypes.NameIdentifier, authenticatedUserId.Value.ToString()),
                    new Claim(ClaimTypes.Name, "rajesh"),
                    new Claim(ClaimTypes.Role, role),
                    new Claim("BranchID", "1"),
                    new Claim("IsHeadOffice", "true")
                };
                httpContext.User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestJwt"));
            }

            controller.ControllerContext = new ControllerContext { HttpContext = httpContext };
        }

        private static byte[] BuildAuthData(string rpId, uint signCount)
        {
            var buf = new byte[37];
            var rpHash = SHA256.HashData(Encoding.UTF8.GetBytes(rpId.ToLowerInvariant()));
            Buffer.BlockCopy(rpHash, 0, buf, 0, 32);
            buf[32] = 0x05; // UP (0x01) + UV (0x04)
            BinaryPrimitives.WriteUInt32BigEndian(buf.AsSpan(33, 4), signCount);
            return buf;
        }

        private static byte[] BuildClientData(string type, string challenge, string origin)
        {
            var json = JsonSerializer.Serialize(new { type, challenge, origin });
            return Encoding.UTF8.GetBytes(json);
        }

        private static async Task SeedUserAndMastersAsync(AppDbContext db, bool isLocked = false)
        {
            db.Roles.Add(new Role { RoleID = 1, RoleName = "Admin" });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", IsActive = true });
            var today = DateTime.Today;
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = $"{today.Year}-{today.Year + 1}",
                StartDate = today.AddMonths(-6),
                EndDate = today.AddMonths(6),
                IsActive = true,
                IsClosed = false
            });
            db.Users.Add(new User
            {
                UserID = 1,
                Username = "rajesh",
                PasswordHash = "unused",
                RoleID = 1,
                DefaultBranchID = 1,
                IsActive = true,
                IsLocked = isLocked,
                RequirePasswordChange = false
            });
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task BiometricRegisterAndPasswordlessLogin_WithValidEcdsaP256_SucceedsAndLogsAudit()
        {
            using var db = CreateContext();
            await SeedUserAndMastersAsync(db);

            const string origin = "https://bambavadeurban.hellomindspace.in";
            const string rpId = "bambavadeurban.hellomindspace.in";

            var webAuthn = new WebAuthnService();
            var controller = new AuthController(db, CreateConfig(), webAuthnService: webAuthn);

            using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
            var spkiBase64Url = WebAuthnService.Base64UrlEncode(ecdsa.ExportSubjectPublicKeyInfo());
            var credId = WebAuthnService.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));

            // 1. Register Options (Authenticated)
            AttachHttpContext(controller, origin, authenticatedUserId: 1);
            var regOptResult = await controller.BiometricRegisterOptions(new BiometricRegisterOptionsRequestDto { DeviceName = "Counter-1 Laptop" });
            var regOptOk = Assert.IsType<OkObjectResult>(regOptResult);
            var regChallenge = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Serialize(regOptOk.Value)).GetProperty("challenge").GetString()!;

            // 2. Register Verify
            var regClientData = BuildClientData("webauthn.create", regChallenge, origin);
            var regAuthData = BuildAuthData(rpId, 1);

            var regVerifyRes = await controller.BiometricRegisterVerify(new BiometricRegisterVerifyRequestDto
            {
                Challenge = regChallenge,
                CredentialId = credId,
                ClientDataJSON = WebAuthnService.Base64UrlEncode(regClientData),
                AuthenticatorData = WebAuthnService.Base64UrlEncode(regAuthData),
                PublicKeySpki = spkiBase64Url,
                PublicKeyAlgorithm = -7,
                DeviceName = "Counter-1 Laptop"
            });
            Assert.IsType<OkObjectResult>(regVerifyRes);

            // 3. Login Options (Anonymous)
            AttachHttpContext(controller, origin, authenticatedUserId: null);
            var loginOptResult = await controller.BiometricLoginOptions(new BiometricLoginOptionsRequestDto { Username = "rajesh" });
            var loginOptOk = Assert.IsType<OkObjectResult>(loginOptResult);
            var loginChallenge = JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Serialize(loginOptOk.Value)).GetProperty("challenge").GetString()!;

            // 4. Sign assertion with ECDSA P-256 private key (Rfc3279DerSequence)
            var loginClientData = BuildClientData("webauthn.get", loginChallenge, origin);
            var loginAuthData = BuildAuthData(rpId, 2);
            var clientDataHash = SHA256.HashData(loginClientData);
            var signedPayload = new byte[loginAuthData.Length + clientDataHash.Length];
            Buffer.BlockCopy(loginAuthData, 0, signedPayload, 0, loginAuthData.Length);
            Buffer.BlockCopy(clientDataHash, 0, signedPayload, loginAuthData.Length, clientDataHash.Length);
            var signature = ecdsa.SignData(signedPayload, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);

            // 5. Login Verify -> Passwordless JWT issued!
            var loginVerifyRes = await controller.BiometricLoginVerify(new BiometricLoginVerifyRequestDto
            {
                Challenge = loginChallenge,
                CredentialId = credId,
                ClientDataJSON = WebAuthnService.Base64UrlEncode(loginClientData),
                AuthenticatorData = WebAuthnService.Base64UrlEncode(loginAuthData),
                Signature = WebAuthnService.Base64UrlEncode(signature),
                BranchID = 1,
                FinancialYearID = 1,
                BusinessDate = DateTime.Today
            });

            var ok = Assert.IsType<OkObjectResult>(loginVerifyRes.Result);
            var dto = Assert.IsType<LoginResponseDto>(ok.Value);
            Assert.False(string.IsNullOrWhiteSpace(dto.Token));
            Assert.Equal("rajesh", dto.Username);

            // SignCount updated & AuditLogs recorded
            var savedCred = await db.UserBiometricCredentials.SingleAsync();
            Assert.Equal(2u, savedCred.SignCount);
            Assert.True(await db.AuditLogs.AnyAsync(a => a.Action == "BIOMETRIC_REGISTERED"));
            Assert.True(await db.AuditLogs.AnyAsync(a => a.Action == "BIOMETRIC_LOGIN_SUCCESS"));

            // 6. Replay same challenge -> must be rejected (401)
            var replayRes = await controller.BiometricLoginVerify(new BiometricLoginVerifyRequestDto
            {
                Challenge = loginChallenge,
                CredentialId = credId,
                ClientDataJSON = WebAuthnService.Base64UrlEncode(loginClientData),
                AuthenticatorData = WebAuthnService.Base64UrlEncode(loginAuthData),
                Signature = WebAuthnService.Base64UrlEncode(signature),
                BranchID = 1,
                FinancialYearID = 1,
                BusinessDate = DateTime.Today
            });
            Assert.IsType<UnauthorizedObjectResult>(replayRes.Result);
        }

        [Fact]
        public async Task BiometricLoginVerify_WithInvalidSignatureOrLockedUser_ReturnsUnauthorized()
        {
            using var db = CreateContext();
            await SeedUserAndMastersAsync(db, isLocked: false);

            const string origin = "https://bambavadeurban.hellomindspace.in";
            const string rpId = "bambavadeurban.hellomindspace.in";
            var webAuthn = new WebAuthnService();
            var controller = new AuthController(db, CreateConfig(), webAuthnService: webAuthn);

            using var realKey = ECDsa.Create(ECCurve.NamedCurves.nistP256);
            using var wrongKey = ECDsa.Create(ECCurve.NamedCurves.nistP256);
            var credId = WebAuthnService.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));

            db.UserBiometricCredentials.Add(new UserBiometricCredential
            {
                UserID = 1,
                CredentialIdBase64 = credId,
                PublicKeyBase64 = WebAuthnService.Base64UrlEncode(realKey.ExportSubjectPublicKeyInfo()),
                PublicKeyAlgorithm = -7,
                SignCount = 1,
                DeviceName = "Laptop",
                RpId = rpId,
                IsActive = true
            });
            await db.SaveChangesAsync();

            AttachHttpContext(controller, origin, authenticatedUserId: null);
            var challenge = webAuthn.IssueChallenge("login", 1, rpId);
            var clientData = BuildClientData("webauthn.get", challenge, origin);
            var authData = BuildAuthData(rpId, 2);
            var payload = new byte[authData.Length + 32];
            Buffer.BlockCopy(authData, 0, payload, 0, authData.Length);
            Buffer.BlockCopy(SHA256.HashData(clientData), 0, payload, authData.Length, 32);

            // Wrong key signature -> 401
            var badSig = wrongKey.SignData(payload, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
            var badRes = await controller.BiometricLoginVerify(new BiometricLoginVerifyRequestDto
            {
                Challenge = challenge,
                CredentialId = credId,
                ClientDataJSON = WebAuthnService.Base64UrlEncode(clientData),
                AuthenticatorData = WebAuthnService.Base64UrlEncode(authData),
                Signature = WebAuthnService.Base64UrlEncode(badSig),
                BranchID = 1,
                FinancialYearID = 1,
                BusinessDate = DateTime.Today
            });
            Assert.IsType<UnauthorizedObjectResult>(badRes.Result);

            // Lock user -> even valid key must fail 401
            var u = await db.Users.SingleAsync(x => x.UserID == 1);
            u.IsLocked = true;
            await db.SaveChangesAsync();

            var challenge2 = webAuthn.IssueChallenge("login", 1, rpId);
            var clientData2 = BuildClientData("webauthn.get", challenge2, origin);
            var authData2 = BuildAuthData(rpId, 3);
            var payload2 = new byte[authData2.Length + 32];
            Buffer.BlockCopy(authData2, 0, payload2, 0, authData2.Length);
            Buffer.BlockCopy(SHA256.HashData(clientData2), 0, payload2, authData2.Length, 32);
            var goodSig = realKey.SignData(payload2, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);

            var lockedRes = await controller.BiometricLoginVerify(new BiometricLoginVerifyRequestDto
            {
                Challenge = challenge2,
                CredentialId = credId,
                ClientDataJSON = WebAuthnService.Base64UrlEncode(clientData2),
                AuthenticatorData = WebAuthnService.Base64UrlEncode(authData2),
                Signature = WebAuthnService.Base64UrlEncode(goodSig),
                BranchID = 1,
                FinancialYearID = 1,
                BusinessDate = DateTime.Today
            });
            Assert.IsType<UnauthorizedObjectResult>(lockedRes.Result);
        }
    }
}
