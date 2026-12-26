import express from 'express';
import { denyRoles, requireAuth } from '../../middleware/auth.js';
import { getActivityHandler } from './activity.controller.js';

const router = express.Router();

router.use(requireAuth);
router.use(denyRoles('technician'));

router.get('/', getActivityHandler);

export const activityRouter = router;
