using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Bhisi.Api.Services
{
    public sealed record SavedTicketFile(string FullPath, string OriginalFileName, string ContentType);

    public sealed record CrmSyncPushResult(bool Synced, string? CrmTicketNumber, string? ErrorMessage);

    public interface IMindspaceCrmSupportSyncService
    {
        bool IsConfigured { get; }
        Task<CrmSyncPushResult> PushTicketAsync(SupportTicket ticket, IReadOnlyList<SavedTicketFile> files, CancellationToken ct = default);
        Task SyncStatusesAsync(AppDbContext db, IList<SupportTicket> localTickets, CancellationToken ct = default);
    }

    /// <summary>
    /// Server-to-server bridge forwarding Smart Banking (CBS 24x7) support calls &amp; screenshots
    /// to Mindspace CRM and pulling live status / resolution updates back into Smart Banking.
    /// Keeps the Bank's X-Api-Key strictly server-side inside appsettings.json.
    /// </summary>
    public sealed class MindspaceCrmSupportSyncService : IMindspaceCrmSupportSyncService
    {
        private readonly HttpClient _http;
        private readonly IConfiguration _config;
        private readonly ILogger<MindspaceCrmSupportSyncService> _logger;

        public MindspaceCrmSupportSyncService(
            HttpClient http,
            IConfiguration config,
            ILogger<MindspaceCrmSupportSyncService> logger)
        {
            _http = http;
            _config = config;
            _logger = logger;
        }

        private bool Enabled => _config.GetValue<bool>("MindspaceCrm:Enabled");
        private string BaseUrl => (_config["MindspaceCrm:BaseUrl"] ?? string.Empty).Trim().TrimEnd('/');
        private string ApiKey => (_config["MindspaceCrm:ApiKey"] ?? string.Empty).Trim();
        private int TimeoutSeconds => Math.Clamp(_config.GetValue<int?>("MindspaceCrm:TimeoutSeconds") ?? 15, 3, 60);

        public bool IsConfigured => Enabled && !string.IsNullOrWhiteSpace(BaseUrl) && !string.IsNullOrWhiteSpace(ApiKey);

        public async Task<CrmSyncPushResult> PushTicketAsync(
            SupportTicket ticket,
            IReadOnlyList<SavedTicketFile> files,
            CancellationToken ct = default)
        {
            if (!IsConfigured)
                return new CrmSyncPushResult(false, null, "MindspaceCrm sync is not configured.");

            try
            {
                using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                cts.CancelAfter(TimeSpan.FromSeconds(TimeoutSeconds));

                using var form = new MultipartFormDataContent();
                form.Add(new StringContent(ticket.TicketNo ?? string.Empty), "TicketNo");
                form.Add(new StringContent(ticket.BranchID.ToString()), "BranchID");
                form.Add(new StringContent(ticket.BranchName ?? "Main Branch"), "BranchName");
                form.Add(new StringContent(ticket.Username ?? "User"), "Username");
                if (!string.IsNullOrWhiteSpace(ticket.ContactNumber))
                    form.Add(new StringContent(ticket.ContactNumber), "ContactNumber");
                form.Add(new StringContent(ticket.ModuleCategory ?? "General"), "ModuleCategory");
                form.Add(new StringContent(ticket.Priority ?? "MEDIUM"), "Priority");
                form.Add(new StringContent(ticket.Subject ?? string.Empty), "Subject");
                form.Add(new StringContent(ticket.Description ?? string.Empty), "Description");
                if (!string.IsNullOrWhiteSpace(ticket.SystemInfoJson))
                    form.Add(new StringContent(ticket.SystemInfoJson), "SystemInfoJson");

                var openStreams = new List<FileStream>();
                try
                {
                    foreach (var f in files)
                    {
                        if (!File.Exists(f.FullPath)) continue;
                        var stream = File.OpenRead(f.FullPath);
                        openStreams.Add(stream);
                        var content = new StreamContent(stream);
                        if (!string.IsNullOrWhiteSpace(f.ContentType))
                            content.Headers.ContentType = MediaTypeHeaderValue.Parse(f.ContentType);
                        form.Add(content, "screenshots", f.OriginalFileName);
                    }

                    using var request = new HttpRequestMessage(HttpMethod.Post, $"{BaseUrl}/api/v1/integrations/support/tickets");
                    request.Headers.Add("X-Api-Key", ApiKey);
                    request.Headers.Add("Idempotency-Key", $"cbs:{ticket.TicketNo}");
                    request.Content = form;

                    using var response = await _http.SendAsync(request, cts.Token);
                    var body = await response.Content.ReadAsStringAsync(cts.Token);

                    if (!response.IsSuccessStatusCode)
                    {
                        _logger.LogWarning("Mindspace CRM ticket push failed ({StatusCode}): {Body}", (int)response.StatusCode, body);
                        return new CrmSyncPushResult(false, null, $"HTTP {(int)response.StatusCode}");
                    }

                    string? crmTicketNo = null;
                    try
                    {
                        using var doc = JsonDocument.Parse(body);
                        if (doc.RootElement.TryGetProperty("ticket", out var tEl) &&
                            tEl.TryGetProperty("ticketNumber", out var numEl))
                        {
                            crmTicketNo = numEl.GetString();
                        }
                    }
                    catch { /* ignore parse errors */ }

                    return new CrmSyncPushResult(true, crmTicketNo, null);
                }
                finally
                {
                    foreach (var s in openStreams) s.Dispose();
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Mindspace CRM unreachable while pushing ticket {TicketNo}. Local ticket preserved.", ticket.TicketNo);
                return new CrmSyncPushResult(false, null, ex.Message);
            }
        }

        public async Task SyncStatusesAsync(AppDbContext db, IList<SupportTicket> localTickets, CancellationToken ct = default)
        {
            if (!IsConfigured || localTickets.Count == 0)
                return;

            try
            {
                using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                cts.CancelAfter(TimeSpan.FromSeconds(TimeoutSeconds));

                using var request = new HttpRequestMessage(HttpMethod.Get, $"{BaseUrl}/api/v1/integrations/support/tickets?pageSize=100");
                request.Headers.Add("X-Api-Key", ApiKey);

                using var response = await _http.SendAsync(request, cts.Token);
                if (!response.IsSuccessStatusCode) return;

                var json = await response.Content.ReadAsStringAsync(cts.Token);
                using var doc = JsonDocument.Parse(json);
                if (!doc.RootElement.TryGetProperty("items", out var itemsEl) || itemsEl.ValueKind != JsonValueKind.Array)
                    return;

                var crmByExternalNo = new Dictionary<string, (string Status, string? Resolution, DateTime? ResolvedAtUtc)>(StringComparer.OrdinalIgnoreCase);
                foreach (var item in itemsEl.EnumerateArray())
                {
                    var extNo = item.TryGetProperty("externalTicketNo", out var e) ? e.GetString() : null;
                    if (string.IsNullOrWhiteSpace(extNo)) continue;

                    var crmStatus = item.TryGetProperty("status", out var s) ? s.GetString() ?? "Open" : "Open";
                    var mappedStatus = MapCrmStatusToSmartBanking(crmStatus);
                    var resolution = item.TryGetProperty("resolutionSummary", out var r) ? r.GetString() : null;
                    DateTime? resolvedAt = null;
                    if (item.TryGetProperty("resolvedAtUtc", out var ra) && ra.ValueKind == JsonValueKind.String &&
                        DateTime.TryParse(ra.GetString(), out var parsedDate))
                    {
                        resolvedAt = parsedDate.ToLocalTime();
                    }

                    crmByExternalNo[extNo] = (mappedStatus, resolution, resolvedAt);
                }

                if (crmByExternalNo.Count == 0) return;

                var dirtyIds = new List<(int TicketId, string Status, string? Resolution, DateTime? ResolvedAt)>();
                foreach (var local in localTickets)
                {
                    if (!crmByExternalNo.TryGetValue(local.TicketNo, out var crmState)) continue;

                    var changed = !string.Equals(local.Status, crmState.Status, StringComparison.OrdinalIgnoreCase) ||
                                  (!string.IsNullOrWhiteSpace(crmState.Resolution) &&
                                   !string.Equals(local.ResolutionRemarks, crmState.Resolution, StringComparison.Ordinal));

                    if (changed)
                    {
                        local.Status = crmState.Status;
                        if (!string.IsNullOrWhiteSpace(crmState.Resolution))
                            local.ResolutionRemarks = crmState.Resolution;
                        if (crmState.ResolvedAtUtc.HasValue)
                            local.ResolvedAt = crmState.ResolvedAtUtc;

                        dirtyIds.Add((local.TicketID, local.Status, local.ResolutionRemarks, local.ResolvedAt));
                    }
                }

                if (dirtyIds.Count > 0)
                {
                    var ids = dirtyIds.Select(d => d.TicketId).ToList();
                    var tracked = await db.SupportTickets.Where(t => ids.Contains(t.TicketID)).ToListAsync(ct);
                    foreach (var entity in tracked)
                    {
                        var upd = dirtyIds.First(d => d.TicketId == entity.TicketID);
                        entity.Status = upd.Status;
                        entity.ResolutionRemarks = upd.Resolution;
                        entity.ResolvedAt = upd.ResolvedAt;
                        entity.UpdatedOn = DateTime.Now;
                    }
                    await db.SaveChangesAsync(ct);
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Could not sync live ticket statuses from Mindspace CRM; returning local tickets.");
            }
        }

        private static string MapCrmStatusToSmartBanking(string crmStatus) => crmStatus.Trim().ToUpperInvariant() switch
        {
            "INPROGRESS" or "IN_PROGRESS" or "WAITINGONCUSTOMER" or "WAITING_ON_CUSTOMER" => "IN_PROGRESS",
            "RESOLVED" => "RESOLVED",
            "CLOSED" => "CLOSED",
            _ => "OPEN"
        };
    }
}
