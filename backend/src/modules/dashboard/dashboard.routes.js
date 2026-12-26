import express from 'express';
import { denyRoles, requireAuth } from '../../middleware/auth.js';
import { getDashboardData } from './dashboard.controller.js';

const router = express.Router();

router.use(requireAuth);
router.use(denyRoles('technician'));

router.get('/', getDashboardData);

export const dashboardRouter = router;
