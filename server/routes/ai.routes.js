// OrderIt - (c) 2026 Sai Pavan (https://github.com/Saipavanavsp). All rights reserved.
import { endpointQuota } from '../services/cache.js';
import { Router } from 'express';
import * as ctrl from '../controllers/ai.controller.js';
import { optionalAuth, protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { aiLimiter } from '../middleware/rateLimiters.js';
import { chatSchema, nlSearchQuery, productIdParam, recommendQuery } from '../validators/ai.validators.js';

const router = Router();

router.get('/status', ctrl.status);
router.post('/chat', aiLimiter, optionalAuth, endpointQuota('chat', 20), validate({ body: chatSchema }), ctrl.chat);
router.get('/search', validate({ query: nlSearchQuery }), ctrl.search);
router.get('/recommendations/me', protect, validate({ query: recommendQuery }), ctrl.forUser);
router.get(
  '/recommendations/:productId',
  validate({ params: productIdParam, query: recommendQuery }),
  ctrl.forProduct,
);

export default router;
