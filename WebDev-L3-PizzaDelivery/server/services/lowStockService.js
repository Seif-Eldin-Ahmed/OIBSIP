const Topping = require("../models/Topping");
const { sendEmail } = require("../utils/emailService");

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

async function checkLowStock() {
  await Topping.updateMany(
    { $expr: { $gt: ["$stock", "$lowStockThreshold"] }, lowStockAlertSent: true },
    { $set: { lowStockAlertSent: false } },
  );

  const candidates = await Topping.find({
    $expr: { $lte: ["$stock", "$lowStockThreshold"] },
    lowStockAlertSent: false,
  }).select("name category stock lowStockThreshold");
  if (!candidates.length) return 0;

  const ids = candidates.map((item) => item._id);
  // Claim alerts atomically so concurrent app instances cannot email the same item.
  const claimedIds = [];
  for (const id of ids) {
    const claim = await Topping.updateOne(
      { _id: id, $expr: { $lte: ["$stock", "$lowStockThreshold"] }, lowStockAlertSent: false },
      { $set: { lowStockAlertSent: true } },
    );
    if (claim.modifiedCount) claimedIds.push(id);
  }
  if (!claimedIds.length) return 0;

  const alerted = await Topping.find({ _id: { $in: claimedIds }, lowStockAlertSent: true })
    .select("name category stock lowStockThreshold");
  try {
    const recipient = process.env.ADMIN_EMAIL;
    if (!recipient) throw new Error("ADMIN_EMAIL is not configured");
    const text = alerted.map((item) => `${item.name} (${item.category}): ${item.stock} remaining (Threshold: ${item.lowStockThreshold})`).join("\n");
    const html = alerted.map((item) => `<li><strong>${escapeHtml(item.name)}</strong> (${escapeHtml(item.category)}): ${item.stock} remaining. Threshold: ${item.lowStockThreshold}</li>`).join("");
    await sendEmail({
      to: recipient,
      subject: "Low Stock Alert - Pizza Delivery",
      text: `The following ingredients have low stock:\n\n${text}`,
      html: `<h2>Low Stock Alert</h2><p>The following ingredients need restocking:</p><ul>${html}</ul>`,
    });
    return alerted.length;
  } catch (error) {
    await Topping.updateMany({ _id: { $in: claimedIds } }, { $set: { lowStockAlertSent: false } });
    throw error;
  }
}

module.exports = { checkLowStock };
