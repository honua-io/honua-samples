import { escapeAttr, escapeHtml } from './markdown-lite.mjs';

const BUILDER_UNAVAILABLE = 'This demo has no app-builder import yet. Use View code to build it yourself.';

export function renderGalleryCardActions({ openUrl, codeUrl, openUnavailableReason }) {
  return [
    renderAction({ id: 'open', label: 'Open it', url: openUrl,
      reason: openUnavailableReason || 'No runnable browser demo is published for this sample.' }),
    renderAction({ id: 'build', label: 'Build in app builder', reason: BUILDER_UNAVAILABLE }),
    renderAction({ id: 'code', label: 'View code', url: codeUrl,
      reason: 'Source is unavailable until a published bundle identifies its revision.' }),
  ].join('');
}

function renderAction({ id, label, url, reason }) {
  const marker = `data-gallery-action="${id}"`;
  if (url) {
    return `<a ${marker} href="${escapeAttr(url)}">${escapeHtml(label)} &rarr;</a>`;
  }
  return `<span ${marker} data-unavailable-reason="${escapeAttr(reason)}" class="action-unavailable"><span>${escapeHtml(label)}</span><small>${escapeHtml(reason)}</small></span>`;
}

export async function assertGalleryCardActions(page) {
  const failures = await page.locator('.card, .starter-card').evaluateAll((cards) => {
    if (!cards.length) return ['No gallery cards found'];
    return cards.flatMap((card) => {
      const name = card.dataset.id || card.querySelector('h3')?.textContent;
      return ['open', 'build', 'code'].flatMap((id) => {
        const actions = card.querySelectorAll(`[data-gallery-action="${id}"]`);
        if (actions.length !== 1) return [`${name}: expected one ${id} action`];
        const action = actions[0];
        if (action.tagName !== 'A') {
          const reason = action.dataset.unavailableReason?.trim();
          return reason && action.textContent.includes(reason) ? [] : [`${name}: ${id} has no visible reason`];
        }
        const url = action.getAttribute('href');
        if (!url || /^(?:null|undefined|#|javascript:)/i.test(url)) return [`${name}: invalid ${id} URL`];
        if (id === 'code' && !/^https:\/\/github\.com\/honua-io\/[^/]+\/(?:tree|blob)\/[a-f0-9]{40}\//.test(url)) {
          return [`${name}: code URL is not pinned to a source commit`];
        }
        return [];
      });
    });
  });
  if (failures.length) throw new Error(failures.join('\n'));
}
