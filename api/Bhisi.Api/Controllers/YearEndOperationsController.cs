using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Bhisi.Api.Helpers;
using Bhisi.Api.Services;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    [EnforceBranchScope]
    public class YearEndOperationsController : ControllerBase
    {
        private readonly IYearEndService _yearEndService;

        public YearEndOperationsController(IYearEndService yearEndService)
        {
            _yearEndService = yearEndService;
        }

        [HttpGet("status/{branchId}")]
        public async Task<IActionResult> GetStatus(int branchId)
        {
            var status = await _yearEndService.GetYearEndStatusAsync(branchId);
            return Ok(status);
        }

        [HttpPost("close/{branchId}")]
        [Authorize(Roles = "SuperAdmin,Admin,SystemAdmin,HeadOffice,HO_Manager,HO Manager")]
        public async Task<IActionResult> CloseYear(int branchId)
        {
            int userId = User.GetUserId();
            if (userId <= 0)
            {
                return Unauthorized(new { Message = "अवैध वापरकर्ता सत्र. कृपया पुन्हा लॉगिन करा." });
            }

            var result = await _yearEndService.CloseFinancialYearWithChecksAsync(userId);
            if (result.Success)
            {
                return Ok(result);
            }

            return BadRequest(new
            {
                Message = result.Message,
                BlockingReasons = result.BlockingReasons
            });
        }
    }
}
