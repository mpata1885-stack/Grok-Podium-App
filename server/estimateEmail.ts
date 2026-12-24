import type { EstimateTier, HvacEstimate } from '../src/types/estimates.ts';
import { estimateLineDisplayName } from '../src/utils/estimateDiscounts.ts';
import { formatMoney, isLineIncluded, lineItemAmount, tierTotal } from '../src/utils/estimateMath.ts';
import { estimateEmailCardsPerRow, estimateOptionsLabel } from '../src/utils/estimateTiers.ts';
import { DEFAULT_FINANCING_APPLY_URL, resolveFinancingApplyUrl } from '../src/utils/financing.ts';

const CONTACT_PHONE = '(508) 987-4822';
const CONTACT_EMAIL = 'mpatalano@monomoymechanical.com';
export const EMAIL_DESCRIPTION_PREVIEW_CHARS = 150;
export const EMAIL_LOGO_URL =
  'https://dispatchflow-hvac-production.up.railway.app/assets/monomoy-mechanical-logo.png';

export {
  isValidEmailAddress as isValidEmail,
  parseEmailList,
  mergeEmailRecipients,
} from '../src/utils/companyEmail.ts';

export function defaultEstimateEmailSubject(estimateNumber: string): string {
  return `Your HVAC Estimate (${estimateNumber}) — Monomoy Mechanical`;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function optionAnchorId(tier: Pick<EstimateTier, 'key'>): string {
  return String(tier.key || 'option').trim() || 'option';
}

export function optionExpandUrl(proposalUrl: string, optionId: string): string {
  const base = proposalUrl.trim();
  const id = optionId.trim();
  if (!base || !id) return base;
  const encoded = encodeURIComponent(id);
  const joiner = base.includes('?') ? '&' : '?';
  return `${base}${joiner}expand=${encoded}#option-${encoded}`;
}

export function truncateAtWordBoundary(
  value: string,
  maxChars = EMAIL_DESCRIPTION_PREVIEW_CHARS
): { preview: string; truncated: boolean } {
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return { preview: '', truncated: false };
  if (text.length <= maxChars) return { preview: text, truncated: false };

  const slice = text.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = (lastSpace >= Math.floor(maxChars * 0.6) ? slice.slice(0, lastSpace) : slice).replace(
    /[.,;:!?-]+$/,
    ''
  );
  return { preview: `${cut}…`, truncated: true };
}

export function emailOptionPreviewText(
  value: string,
  maxChars = EMAIL_DESCRIPTION_PREVIEW_CHARS
): { preview: string; truncated: boolean } {
  return truncateAtWordBoundary(value, maxChars);
}

function optionDescription(tier: EstimateTier): string {
  const summary = (tier.summary || '').trim();
  if (summary) return summary;
  return tier.lineItems
    .filter((item) => isLineIncluded(item) && item.kind !== 'discount')
    .map((item) => (item.description || item.name || '').trim())
    .filter(Boolean)
    .join(' ');
}

export function optionEmailPreviewSource(tier: EstimateTier): string {
  return optionDescription(tier);
}

function optionHighlights(tier: EstimateTier): string[] {
  const highlights: string[] = [];
  const subtitle = (tier.subtitle || '').trim().toLowerCase();
  for (const item of tier.lineItems) {
    if (!isLineIncluded(item) || item.kind === 'discount') continue;
    const name = item.name.trim();
    if (!name || highlights.includes(name)) continue;
    if (subtitle && name.toLowerCase() === subtitle) continue;
    highlights.push(name);
    if (highlights.length >= 4) break;
  }
  return highlights.slice(0, 4);
}

function optionTitle(tier: EstimateTier): string {
  const title = (tier.title || 'Option').trim();
  const subtitle = (tier.subtitle || '').trim();
  if (subtitle && !title.toLowerCase().includes(subtitle.toLowerCase())) {
    return `${title} — ${subtitle}`;
  }
  return title;
}

function optionDiscountLines(tier: EstimateTier): string[] {
  return tier.lineItems
    .filter((item) => isLineIncluded(item) && item.kind === 'discount')
    .map((item) => `${estimateLineDisplayName(item)}: ${formatMoney(lineItemAmount(item))}`);
}

function optionCardHtml(
  tier: EstimateTier,
  recommended: boolean,
  proposalUrl: string,
  widthPercent: number
): string {
  const highlights = optionHighlights(tier)
    .map(
      (item) =>
        `<li style="margin:0 0 6px 0;color:#334155;font-size:13px;line-height:1.45;">${escapeHtml(item)}</li>`
    )
    .join('');
  const preview = emailOptionPreviewText(optionEmailPreviewSource(tier));
  const optionId = optionAnchorId(tier);
  const expandUrl = optionExpandUrl(proposalUrl, optionId);
  const descriptionHtml = preview.preview
    ? `<div style="margin:10px 0 8px 0;padding:10px 10px;background:#f4f9fc;border:1px solid #d4eef8;border-radius:8px;font-size:13px;line-height:1.45;color:#334155;">${escapeHtml(preview.preview)}</div>`
    : '';
  const showMoreHtml = preview.truncated
    ? `<div style="margin:0 0 10px 0;"><a href="${escapeHtml(expandUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:13px;font-weight:700;color:#0855A6;text-decoration:underline;">Show more</a></div>`
    : '';
  const total = tierTotal(tier);
  const discountHtml = optionDiscountLines(tier)
    .map(
      (line) =>
        `<div style="margin-top:6px;font-size:12px;line-height:1.4;color:#047857;">${escapeHtml(line)}</div>`
    )
    .join('');
  const badge = recommended
    ? `<div style="display:inline-block;margin-bottom:8px;padding:3px 8px;border-radius:999px;background:#0855A6;color:#ffffff;font-size:10px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;">Recommended</div>`
    : '';
  return `
    <td class="option-card" valign="top" style="width:${widthPercent}%;padding:6px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #d4eef8;border-radius:12px;background:#ffffff;overflow:hidden;">
        <tr>
          <td style="height:6px;background:#25A9DF;font-size:0;line-height:0;">&nbsp;</td>
        </tr>
        <tr>
          <td style="padding:16px 14px 18px 14px;">
            ${badge}
            <div style="font-size:16px;font-weight:700;color:#031B34;">${escapeHtml(optionTitle(tier))}</div>
            ${descriptionHtml}
            ${showMoreHtml}
            <ul style="margin:10px 0 12px 18px;padding:0;">${highlights || '<li style="margin:0;color:#64748b;font-size:13px;">See the hosted estimate for full details.</li>'}</ul>
            <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;">Total Price</div>
            <div style="margin-top:4px;font-size:20px;font-weight:700;color:#0855A6;">${escapeHtml(formatMoney(total))}</div>
            ${discountHtml}
          </td>
        </tr>
      </table>
    </td>
  `;
}

export function buildEstimateEmailHtml(input: {
  estimate: HvacEstimate;
  personalNote: string;
  viewUrl: string;
  financingApplyUrl?: string;
}): string {
  const { estimate, personalNote, viewUrl } = input;
  const financingApplyUrl = resolveFinancingApplyUrl(input.financingApplyUrl || DEFAULT_FINANCING_APPLY_URL);
  const customerName = estimate.customerName.trim() || 'there';
  const address = estimate.customerAddress.trim();
  const noteHtml = personalNote.trim()
    ? `<p style="margin:0 0 18px 0;font-size:15px;line-height:1.55;color:#343434;white-space:pre-wrap;">${escapeHtml(personalNote.trim())}</p>`
    : `<p style="margin:0 0 18px 0;font-size:15px;line-height:1.55;color:#343434;">Hi ${escapeHtml(customerName.split(' ')[0] || 'there')}, here are the ${escapeHtml(estimateOptionsLabel(estimate.tiers))} options for your home.</p>`;

  const cardsPerRow = estimateEmailCardsPerRow(estimate.tiers.length);
  const cardWidth = Number((100 / cardsPerRow).toFixed(2));
  const cardRows: string[] = [];
  for (let index = 0; index < estimate.tiers.length; index += cardsPerRow) {
    const rowCards = estimate.tiers
      .slice(index, index + cardsPerRow)
      .map((tier) => optionCardHtml(tier, estimate.recommendedTier === tier.key, viewUrl, cardWidth))
      .join('');
    cardRows.push(`<tr>${rowCards}</tr>`);
  }
  const cards = cardRows.join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(defaultEstimateEmailSubject(estimate.estimateNumber))}</title>
  <style>
    @media only screen and (max-width: 640px) {
      .option-card { display:block !important; width:100% !important; }
      .email-shell { width:100% !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#E8F6FC;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#E8F6FC;padding:16px 0;">
    <tr>
      <td align="center">
        <table role="presentation" class="email-shell" width="640" cellpadding="0" cellspacing="0" style="width:640px;max-width:640px;background:#ffffff;border:1px solid #d4eef8;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="height:4px;background:#0855A6;"></td>
          </tr>
          <tr>
            <td style="padding:22px 24px 8px 24px;background:#031B34;">
              <div style="display:inline-block;background:#ffffff;border-radius:10px;padding:8px 10px;">
                <img src="${EMAIL_LOGO_URL}" alt="Monomoy Mechanical" width="140" height="140" style="display:block;width:140px;height:auto;border:0;outline:none;text-decoration:none;" />
              </div>
              <div style="margin-top:10px;font-size:22px;line-height:1.3;font-weight:700;color:#ffffff;">Your HVAC Estimate</div>
              <div style="margin-top:4px;font-size:13px;color:#d4eef8;">${escapeHtml(estimate.estimateNumber)} · ${escapeHtml(estimateOptionsLabel(estimate.tiers))}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 24px 8px 24px;">
              ${noteHtml}
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px 0;background:#E8F6FC;border:1px solid #d4eef8;border-radius:12px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#0855A6;">Prepared for</div>
                    <div style="margin-top:4px;font-size:16px;font-weight:700;color:#031B34;">${escapeHtml(estimate.customerName.trim() || 'Customer')}</div>
                    <div style="margin-top:4px;font-size:13px;line-height:1.45;color:#334155;">${escapeHtml(address || 'Service address on file with Monomoy Mechanical')}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 18px 8px 18px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                ${cards}
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:18px 24px 8px 24px;">
              <a href="${escapeHtml(viewUrl)}" style="display:inline-block;padding:14px 22px;border-radius:10px;background:#0855A6;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;">View &amp; Approve Estimate</a>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:4px 24px 12px 24px;">
              <a href="${escapeHtml(financingApplyUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 20px;border-radius:10px;border:1px solid #0855A6;background:#ffffff;color:#0855A6;font-size:14px;font-weight:700;text-decoration:none;">Apply for Financing</a>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:0 24px 22px 24px;">
              <div style="font-size:12px;line-height:1.5;color:#64748b;">If the button does not work, copy and paste this link:</div>
              <div style="margin-top:6px;font-size:12px;line-height:1.5;word-break:break-all;">
                <a href="${escapeHtml(viewUrl)}" style="color:#0855A6;">${escapeHtml(viewUrl)}</a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 24px 20px 24px;background:#E8F6FC;border-top:1px solid #d4eef8;">
              <div style="font-size:12px;line-height:1.5;color:#04264A;">Monomoy Mechanical LLC · ${CONTACT_PHONE} · <a href="mailto:${CONTACT_EMAIL}" style="color:#04264A;text-decoration:none;">${CONTACT_EMAIL}</a></div>
              <div style="margin-top:4px;font-size:12px;line-height:1.5;color:#04264A;">Cape Cod HVAC · Reply to this email with any questions.</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildEstimateEmailText(input: {
  estimate: HvacEstimate;
  personalNote: string;
  viewUrl: string;
  financingApplyUrl?: string;
}): string {
  const { estimate, personalNote, viewUrl } = input;
  const financingApplyUrl = resolveFinancingApplyUrl(input.financingApplyUrl || DEFAULT_FINANCING_APPLY_URL);
  const lines = [
    personalNote.trim() || `Hi ${estimate.customerName.split(' ')[0] || 'there'}, here is your Monomoy Mechanical HVAC estimate.`,
    '',
    `Customer: ${estimate.customerName || 'Customer'}`,
    estimate.customerAddress ? `Service address: ${estimate.customerAddress}` : '',
    '',
    ...estimate.tiers.flatMap((tier) => {
      const total = tierTotal(tier);
      const preview = emailOptionPreviewText(optionEmailPreviewSource(tier));
      const optionLines = [optionTitle(tier)];
      if (preview.preview) optionLines.push(`  ${preview.preview}`);
      if (preview.truncated) {
        optionLines.push(`  Show more: ${optionExpandUrl(viewUrl, optionAnchorId(tier))}`);
      }
      optionLines.push(`  Total Price: ${formatMoney(total)}`);
      for (const discountLine of optionDiscountLines(tier)) {
        optionLines.push(`  ${discountLine}`);
      }
      return optionLines;
    }),
    '',
    `View & Approve Estimate: ${viewUrl}`,
    `Apply for Financing: ${financingApplyUrl}`,
    '',
    `Monomoy Mechanical LLC · ${CONTACT_PHONE} · ${CONTACT_EMAIL}`,
  ];
  return lines.filter((line, index, all) => line !== '' || all[index - 1] !== '').join('\n');
}
