import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { getMyCustomerPayments, postMyCustomerPayment, postMyCustomerAmcPayment, removeMySale, putProfilePhoto, getMyJobs, getMySummary, updatePackage } from './salesperson.controller.js';

export const salespersonRouter = Router();

salespersonRouter.use(requireAuth, requireRole('salesperson'));

salespersonRouter.put('/profile-photo', putProfilePhoto);
salespersonRouter.get('/summary', getMySummary);
salespersonRouter.get('/jobs', getMyJobs);
salespersonRouter.patch('/jobs/:jobId/package', updatePackage);
salespersonRouter.delete('/jobs/:jobId', removeMySale);
salespersonRouter.get('/customers/:customerId/payments', getMyCustomerPayments);
salespersonRouter.post('/customers/:customerId/payments', postMyCustomerPayment);
salespersonRouter.post('/customers/:customerId/amc-payment', postMyCustomerAmcPayment);
