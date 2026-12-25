using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;

namespace Bhisi.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    [EnforceBranchScope]
    public class AssetTransfersController : ControllerBase
    {
        private readonly AppDbContext _context;

        public AssetTransfersController(AppDbContext context)
        {
            _context = context;
        }

        // GET: api/AssetTransfers
        [HttpGet]
        public async Task<ActionResult<IEnumerable<AssetTransfer>>> GetAssetTransfers([FromQuery] int? assetId, [FromQuery] int? branchId)
        {
            int? effBranch = User.ResolveOptionalBranchId(branchId > 0 ? branchId : null);
            var query = _context.AssetTransfers
                                .Include(t => t.Asset)
                                .Include(t => t.FromBranch)
                                .Include(t => t.ToBranch)
                                .AsQueryable();
            if (assetId.HasValue)
            {
                query = query.Where(t => t.AssetID == assetId.Value);
            }
            if (effBranch.HasValue && effBranch.Value > 0)
            {
                query = query.Where(t => t.FromBranchID == effBranch.Value || t.ToBranchID == effBranch.Value || t.BranchID == effBranch.Value);
            }
            return await query.OrderByDescending(t => t.TransferDate).ToListAsync();
        }

        // POST: api/AssetTransfers
        [HttpPost]
        public async Task<ActionResult<AssetTransfer>> PostAssetTransfer(AssetTransfer transfer)
        {
            var asset = await _context.Assets
                .Include(a => a.Category)
                .FirstOrDefaultAsync(a => a.AssetID == transfer.AssetID);
            if (asset == null)
            {
                return BadRequest("मालमत्ता सापडली नाही. (Asset not found.)");
            }
            if (!User.CanAccessBranch(asset.BranchID)) return Forbid();

            int fromBranchId = asset.BranchID > 0 ? asset.BranchID : (transfer.FromBranchID > 0 ? transfer.FromBranchID : 1);
            if (!User.IsHeadOfficeAdmin())
            {
                fromBranchId = User.GetOperatingBranchId();
            }

            int toBranchId = transfer.ToBranchID;
            if (toBranchId <= 0 || !await _context.Branches.AsNoTracking().AnyAsync(b => b.BranchID == toBranchId))
            {
                return BadRequest("लक्ष्य शाखा (ToBranchID) अवैध आहे.");
            }

            string? dateErr = await TransactionDateGuardHelper.ValidateOpenBranchesDateAsync(
                _context,
                new[] { fromBranchId, toBranchId },
                transfer.TransferDate,
                "मालमत्ता हस्तांतरण");
            if (dateErr != null)
            {
                return BadRequest(dateErr);
            }

            transfer.FromBranchID = fromBranchId;
            transfer.BranchID = fromBranchId;

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // Post balanced bidirectional IBT Journal pair when transferring across branches
                if (fromBranchId != toBranchId && asset.CurrentBookValue > 0m)
                {
                    int assetLedgerId = asset.Category?.AssetLedgerID ?? 0;
                    if (assetLedgerId <= 0)
                    {
                        string catName = asset.Category?.CategoryName ?? string.Empty;
                        var candidateLedger = await _context.Ledgers
                            .AsNoTracking()
                            .Include(l => l.AccountGroup)
                            .Where(l => l.IsActive &&
                                        (l.AccountType == "Assets" ||
                                         (l.AccountGroup != null && l.AccountGroup.NatureOfGroup == "Assets")))
                            .FirstOrDefaultAsync(l =>
                                (!string.IsNullOrEmpty(catName) && l.LedgerName.Contains(catName)) ||
                                l.LedgerName.Contains("मालमत्ता") ||
                                l.LedgerName.Contains("Asset") ||
                                l.LedgerName.Contains("फर्निचर") ||
                                l.LedgerName.Contains("संगणक"));

                        assetLedgerId = candidateLedger?.LedgerID ?? 0;
                    }

                    if (assetLedgerId <= 0)
                    {
                        await transaction.RollbackAsync();
                        return BadRequest($"मालमत्ता वर्ग '{asset.Category?.CategoryName ?? asset.AssetName}' साठी 'मालमत्ता जी.एल. खाते (Asset Ledger)' मॅप केलेले नाही. कृपया मालमत्ता वर्ग मास्टरमध्ये लेजर मॅप करा.");
                    }

                    decimal transferValue = Math.Round(asset.CurrentBookValue, 2, MidpointRounding.AwayFromZero);
                    var (fromIbtLedgerId, toIbtLedgerId) = await IbtLedgerHelper.GetDirectionalPairIbtLedgerIdsAsync(
                        _context,
                        fromBranchId,
                        toBranchId);

                    int actorUserId = User.GetUserId() > 0 ? User.GetUserId() : (transfer.CreatedBy > 0 ? transfer.CreatedBy : 1);
                    string vchPrefix = $"JV-AST-IBT-{transfer.TransferDate:yyyyMMdd}-";

                    string fromVchNo = await VoucherNumberHelper.NextVoucherNoAsync(_context, vchPrefix, 4);
                    var fromVoucher = new Voucher
                    {
                        BranchID = fromBranchId,
                        VoucherNo = fromVchNo,
                        VoucherDate = transfer.TransferDate,
                        VoucherType = "Journal",
                        Status = "Pending",
                        TotalAmount = transferValue,
                        IsIbtVoucher = true,
                        TargetBranchID = toBranchId,
                        Narration = $"मालमत्ता आंतर-शाखा हस्तांतरण (जावक): {asset.AssetName} ({asset.AssetCode}) -> शाखा #{toBranchId}",
                        CreatedBy = actorUserId,
                        CreatedOn = DateTime.Now,
                        VoucherDetails = new List<VoucherDetail>
                        {
                            new VoucherDetail { LedgerID = fromIbtLedgerId, DrCr = "Dr", Amount = transferValue },
                            new VoucherDetail { LedgerID = assetLedgerId, DrCr = "Cr", Amount = transferValue }
                        }
                    };
                    VoucherBalanceHelper.EnsureBalanced(fromVoucher);
                    _context.Vouchers.Add(fromVoucher);
                    await _context.SaveChangesAsync();

                    string toVchNo = await VoucherNumberHelper.NextVoucherNoAsync(_context, vchPrefix, 4);
                    var toVoucher = new Voucher
                    {
                        BranchID = toBranchId,
                        VoucherNo = toVchNo,
                        VoucherDate = transfer.TransferDate,
                        VoucherType = "Journal",
                        Status = "Pending",
                        TotalAmount = transferValue,
                        IsIbtVoucher = true,
                        TargetBranchID = fromBranchId,
                        RelatedVoucherID = fromVoucher.VoucherID,
                        Narration = $"मालमत्ता आंतर-शाखा हस्तांतरण (आवक): {asset.AssetName} ({asset.AssetCode}) <- शाखा #{fromBranchId}",
                        CreatedBy = actorUserId,
                        CreatedOn = DateTime.Now,
                        VoucherDetails = new List<VoucherDetail>
                        {
                            new VoucherDetail { LedgerID = assetLedgerId, DrCr = "Dr", Amount = transferValue },
                            new VoucherDetail { LedgerID = toIbtLedgerId, DrCr = "Cr", Amount = transferValue }
                        }
                    };
                    VoucherBalanceHelper.EnsureBalanced(toVoucher);
                    _context.Vouchers.Add(toVoucher);
                    await _context.SaveChangesAsync();

                    fromVoucher.RelatedVoucherID = toVoucher.VoucherID;
                    _context.Entry(fromVoucher).State = EntityState.Modified;
                }

                // Update Asset branch and custodian details
                asset.BranchID = toBranchId;
                asset.Custodian = transfer.ToCustodian;
                asset.Location = "हस्तांतरित (Transferred)";
                asset.UpdatedBy = transfer.CreatedBy;
                asset.UpdatedOn = DateTime.Now;

                _context.Entry(asset).State = EntityState.Modified;

                // Add Transfer record
                transfer.CreatedOn = DateTime.Now;
                _context.AssetTransfers.Add(transfer);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return CreatedAtAction("GetAssetTransfers", new { id = transfer.TransferID }, transfer);
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return BadRequest($"Error recording transfer: {ex.Message}");
            }
        }
    }
}
