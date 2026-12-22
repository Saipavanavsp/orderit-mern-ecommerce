// OrderIt - (c) 2026 Sai Pavan (https://github.com/Saipavanavsp). All rights reserved.
import { catalogKey, shareRead } from '../services/cache.js';
import * as assistant from '../services/assistant.service.js';
import * as recommendations from '../services/recommendation.service.js';
import { naturalLanguageSearch } from '../services/nlSearch.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { paginationMeta, sendSuccess } from '../utils/response.js';

export const chat = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.get('accept') !== 'application/x-ndjson') {
    return sendSuccess(res, await assistant.chat(req.body, req.user?._id));
  }
  res.set({ 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' });
  const sent = new Set();
  const result = await assistant.chat(req.body, req.user?._id, product => {
    if (sent.has(product.slug) || res.destroyed) return;
    sent.add(product.slug);
    res.write(JSON.stringify({ product }) + '\n');
  });
  res.end(JSON.stringify({ result }) + '\n');
});

export const status = asyncHandler(async (_req, res) => {
  sendSuccess(res, { assistant: assistant.provider(), name: 'ShopVerse Assistant' });
});

export const search = asyncHandler(async (req, res) => {
  const { q, page, limit } = req.query;
  const result = await shareRead(catalogKey('nl', { q, page, limit }), () => naturalLanguageSearch(q, { page, limit }));
  sendSuccess(res, { interpreted: result.interpreted, products: result.products }, {
    meta: paginationMeta(page, limit, result.total),
  });
});

export const forProduct = asyncHandler(async (req, res) => {
  const products = await recommendations.recommendForProduct(req.params.productId, { limit: req.query.limit });
  sendSuccess(res, { products });
});

export const forUser = asyncHandler(async (req, res) => {
  sendSuccess(res, await recommendations.recommendForUser(req.user._id, { limit: req.query.limit }));
});
