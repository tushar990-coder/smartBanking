using Microsoft.Extensions.Caching.Memory;

namespace Bhisi.Api.Helpers
{
    public sealed record CachedUserAuthState(
        bool IsActive,
        bool IsLocked,
        string? ActiveSessionToken,
        int? DefaultBranchID,
        string? RoleName);

    public sealed record CachedAgentAuthState(
        string? Status,
        bool IsLocked,
        string? ActiveSessionToken,
        int? BranchID);

    public sealed record CachedCustomerAuthState(
        bool IsDeleted,
        string? Status,
        bool IsPortalLocked,
        string? PortalSessionToken,
        int BranchID);

    public static class AuthSessionCacheHelper
    {
        public static readonly TimeSpan DefaultTtl = TimeSpan.FromSeconds(30);

        public static string UserKey(int userId) => $"auth_session_user_{userId}";
        public static string AgentKey(int agentId) => $"auth_session_agent_{agentId}";
        public static string CustomerKey(int customerId) => $"auth_session_cust_{customerId}";

        public static void InvalidateUser(IMemoryCache? cache, int userId)
        {
            if (cache != null && userId > 0)
            {
                cache.Remove(UserKey(userId));
            }
        }

        public static void InvalidateAgent(IMemoryCache? cache, int agentId)
        {
            if (cache != null && agentId > 0)
            {
                cache.Remove(AgentKey(agentId));
            }
        }

        public static void InvalidateCustomer(IMemoryCache? cache, int customerId)
        {
            if (cache != null && customerId > 0)
            {
                cache.Remove(CustomerKey(customerId));
            }
        }
    }
}
