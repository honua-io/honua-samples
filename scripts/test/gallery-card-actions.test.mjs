import assert from 'node:assert/strict';
import test from 'node:test';
import { assertGalleryCardActions, renderGalleryCardActions } from '../lib/gallery-card-actions.mjs';

const codeUrl = `https://github.com/honua-io/honua-samples/tree/${'a'.repeat(40)}/samples/example`;

test('runnable cards expose three actions without promising an unsupported builder import', () => {
  const html = renderGalleryCardActions({ openUrl: './example/', codeUrl });
  assert.equal((html.match(/data-gallery-action=/g) || []).length, 3);
  assert.match(html, /data-gallery-action="open" href="\.\/example\/"/);
  assert.ok(html.includes(`data-gallery-action="code" href="${codeUrl}"`));
  assert.match(html, /data-gallery-action="build" data-unavailable-reason=/);
  assert.match(html, /no app-builder import yet/);
});

test('unpublished and headless samples explain unavailable actions without dead links', () => {
  const html = renderGalleryCardActions({ openUnavailableReason: 'CLI only & local' });
  assert.equal((html.match(/data-unavailable-reason=/g) || []).length, 3);
  assert.match(html, /CLI only &amp; local/);
  assert.doesNotMatch(html, /href=/);
});

test('action URLs and reason text are escaped', () => {
  const html = renderGalleryCardActions({ openUrl: '/demo?x="unsafe"', openUnavailableReason: '<script>' });
  assert.match(html, /href="\/demo\?x=&quot;unsafe&quot;"/);
  assert.doesNotMatch(html, /<script>/);
});

function pageFor(cards) {
  return { locator: () => ({ evaluateAll: async (inspect) => inspect(cards) }) };
}

function cardWith(actions) {
  return { dataset: { id: 'example' }, querySelectorAll: (selector) => {
    const id = selector.match(/"(\w+)"/)[1];
    return actions[id] ? [actions[id]] : [];
  } };
}

const link = (url) => ({ tagName: 'A', getAttribute: () => url });
const unavailable = { tagName: 'SPAN', dataset: { unavailableReason: 'Not published' }, textContent: 'Not published' };

test('browser contract accepts pinned code and explicit unavailable actions', async () => {
  await assertGalleryCardActions(pageFor([cardWith({ open: link('/demo/'), build: unavailable, code: link(codeUrl) })]));
});

test('browser contract rejects empty galleries, missing reasons and mutable code links', async () => {
  await assert.rejects(assertGalleryCardActions(pageFor([])), /No gallery cards/);
  const actions = { open: link('/demo/'), build: { ...unavailable, textContent: 'Unavailable' }, code: link(codeUrl.replace('a'.repeat(40), 'trunk')) };
  await assert.rejects(assertGalleryCardActions(pageFor([cardWith(actions)])), /no visible reason[\s\S]*not pinned/);
});
