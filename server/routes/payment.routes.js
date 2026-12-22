// OrderIt - (c) 2026 Sai Pavan (https://github.com/Saipavanavsp). All rights reserved.
import { asyncHandler } from '../utils/asyncHandler.js';
import { webhook } from '../services/payment.service.js';
import { endpointQuota } from '../services/cache.js';
import { Router } from 'express';
import * as ctrl from '../controllers/order.controller.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { paymentLimiter } from '../middleware/rateLimiters.js';
import { createPaymentSchema, simulatePaymentSchema } from '../validators/order.validators.js';

const router = Router();

router.post('/webhook', asyncHandler(webhook));
router.get('/config', ctrl.paymentConfig);
router.post('/create-order', protect, paymentLimiter, endpointQuota('payment', 30, 900), validate({ body: createPaymentSchema }), ctrl.createPayment);
router.post('/simulate', protect, paymentLimiter, endpointQuota('payment', 30, 900), validate({ body: simulatePaymentSchema }), ctrl.simulatePayment);

export default router;
