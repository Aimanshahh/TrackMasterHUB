import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { getMyJobs, getMySummary, updatePackage } from './salesperson.controller.js';

export const salespersonRouter = Router();

salespersonRouter.use(requireAuth, requireRole('salesperson'));

salespersonRouter.get('/summary', getMySummary);
salespersonRouter.get('/jobs', getMyJobs);
salespersonRouter.patch('/jobs/:jobId/package', updatePackage);
