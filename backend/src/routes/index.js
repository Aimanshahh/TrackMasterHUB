import { Router } from 'express';
import { env } from '../config/env.js';
import { healthRouter } from '../modules/health/health.routes.js';
import { authRouter } from '../modules/auth/auth.routes.js';
import { usersRouter } from '../modules/users/users.routes.js';
import { customersRouter } from '../modules/customers/customers.routes.js';
import { dashboardRouter } from '../modules/dashboard/dashboard.routes.js';
import { activityRouter } from '../modules/activity/activity.routes.js';
import { operationsRouter } from '../modules/operations/operations.routes.js';
import { complaintsRouter } from '../modules/complaints/complaints.routes.js';
import { refundsRouter } from '../modules/refunds/refunds.routes.js';
import { notificationsRouter } from '../modules/notifications/notifications.routes.js';
import { salespersonRouter } from '../modules/salesperson/salesperson.routes.js';
import { pricingRouter } from '../modules/pricing/pricing.routes.js';
import { salesRouter } from '../modules/sales/sales.routes.js';
import { quotationsRouter } from '../modules/quotations/quotations.routes.js';
import { approvalsRouter } from '../modules/approvals/approvals.routes.js';
import { billingRouter } from '../modules/billing/billing.routes.js';
import { managerRouter } from '../modules/manager/manager.routes.js';
import { callsRouter, callsWebhookRouter } from '../modules/calls/calls.routes.js';
import { importsRouter } from '../modules/imports/imports.routes.js';
import { certificatesRouter } from '../modules/certificates/certificates.routes.js';
import { vehiclesRouter } from '../modules/vehicles/vehicles.routes.js';
import { messagesRouter } from '../modules/messages/messages.routes.js';
import { redoRouter } from '../modules/redo/redo.routes.js';
import { technicianRouter } from '../modules/technician/technician.routes.js';
import { technicianPayRouter } from '../modules/technicianPay/technicianPay.routes.js';

/** Every feature module mounts here. Future modules (sales, operations, etc.) follow the same pattern. */
export const apiRouter = Router();

apiRouter.get('/', (req, res) => {
  res.json({
    name: 'TrackMaster Hub API',
    version: env.version,
    environment: env.nodeEnv,
    endpoints: {
      health: '/api/health',
      auth: '/api/auth',
      users: '/api/users',
      customers: '/api/customers',
      dashboard: '/api/dashboard',
      activity: '/api/activity',
      operations: '/api/operations',
      complaints: '/api/complaints',
      notifications: '/api/notifications',
      salesperson: '/api/salesperson',
      sales: '/api/sales',
      quotations: '/api/quotations',
      packages: '/api/packages',
      approvals: '/api/approvals',
      billing: '/api/billing',
      manager: '/api/manager',
      vehicles: '/api/vehicles',
      calls: '/api/calls',
      certificates: '/api/certificates',
      imports: '/api/imports',
      technician: '/api/technician',
      technicianPayments: '/api/technician-payments',
    },
  });
});

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/customers', customersRouter);
apiRouter.use('/dashboard', dashboardRouter);
apiRouter.use('/activity', activityRouter);
apiRouter.use('/operations', operationsRouter);
apiRouter.use('/complaints', complaintsRouter);
apiRouter.use('/notifications', notificationsRouter);
apiRouter.use('/salesperson', salespersonRouter);
apiRouter.use('/packages', pricingRouter);
apiRouter.use('/sales', salesRouter);
apiRouter.use('/quotations', quotationsRouter);
apiRouter.use('/approvals', approvalsRouter);
apiRouter.use('/billing', billingRouter);
apiRouter.use('/refunds', refundsRouter);
apiRouter.use('/manager', managerRouter);
apiRouter.use('/vehicles', vehiclesRouter);
apiRouter.use('/calls', callsRouter);
apiRouter.use('/webhooks/robocall', callsWebhookRouter);
apiRouter.use('/certificates', certificatesRouter);
apiRouter.use('/imports', importsRouter);
apiRouter.use('/messages', messagesRouter);
apiRouter.use('/technician', technicianRouter);
apiRouter.use('/redo', redoRouter);
apiRouter.use('/technician-payments', technicianPayRouter);
