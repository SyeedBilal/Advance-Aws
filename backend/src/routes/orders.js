const express = require('express');
const { body, query, validationResult } = require('express-validator');
const { createOrder, getAllOrders, getOrderById } = require('../services/orderService');
const logger = require('../middleware/logger');

const router = express.Router();

// ── Helper ────────────────────────────────────────────────────────────────────
function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: { message: 'Validation failed', details: errors.array() } });
  }
  next();
}

// ── POST /api/orders — Create Order ──────────────────────────────────────────
router.post(
  '/',
  [
    body('userId').notEmpty().withMessage('userId is required'),
    body('userEmail').isEmail().withMessage('Valid userEmail is required'),
    body('items').isArray({ min: 1 }).withMessage('items must be a non-empty array'),
    body('items.*.name').notEmpty(),
    body('items.*.price').isFloat({ min: 0 }),
    body('items.*.quantity').isInt({ min: 1 }),
  ],
  validate,
  async (req, res, next) => {
    try {
      const order = await createOrder(req.body);
      res.status(201).json({ data: order });
    } catch (err) {
      next(err);
    }
  }
);

// ── GET /api/orders — List Orders ────────────────────────────────────────────
router.get(
  '/',
  [
    query('limit').optional().isInt({ min: 1, max: 100 }),
    query('offset').optional().isInt({ min: 0 }),
    query('status').optional().isIn(['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'TIMED_OUT']),
  ],
  validate,
  async (req, res, next) => {
    try {
      const orders = await getAllOrders({
        limit: parseInt(req.query.limit) || 50,
        offset: parseInt(req.query.offset) || 0,
        status: req.query.status,
      });
      res.json({ data: orders, count: orders.length });
    } catch (err) {
      next(err);
    }
  }
);

// ── GET /api/orders/:id — Get Single Order ────────────────────────────────────
router.get('/:id', async (req, res, next) => {
  try {
    const order = await getOrderById(req.params.id);
    if (!order) return res.status(404).json({ error: { message: 'Order not found' } });
    res.json({ data: order });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
