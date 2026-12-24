import { customerYears, checkDuplicateCustomers, buildFilter, listCustomers, getCustomerById, createCustomer, updateCustomer, deleteCustomer } from './customers.service.js';
import { mergeCustomers, mergePreview } from './merge.service.js';
import { getCustomerHistory } from './history.service.js';
import { makeError } from '../../middleware/errors.js';
import { errorCodes } from '../../config/errorCodes.js';

const allowedSorts = new Set(['createdAt', 'updatedAt', 'name', 'priority', 'followUp']);

async function getCustomers(req, res, next) {
  try {
    const { q, category, priority, followUp, year, month, sort = 'createdAt', direction = 'desc', page = '1', limit = '20' } = req.query;
    /* Finding a duplicate to merge into must see every customer, not only the ones this person owns. */
    const seeAll = req.query.scope === 'all' && ['admin', 'manager', 'operations'].includes(req.user.role);
    const owner = req.user.role === 'admin' || seeAll ? undefined : req.user.id;
    const filter = await buildFilter({ q, category, priority, followUp, owner, year, month });
    const safeSort = allowedSorts.has(sort) ? sort : 'createdAt';
    const safeDirection = direction === 'asc' ? 'asc' : 'desc';
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20));
    return res.json(await listCustomers({ filter, sort: safeSort, direction: safeDirection, page: safePage, limit: safeLimit, includeFinancials: req.user.role !== 'operations' }));
  } catch (error) { next(error); }
}

async function getCustomerYears(req, res, next) {
  try {
    return res.json({ data: await customerYears(req.user.role === 'admin' ? undefined : req.user.id) });
  } catch (error) { next(error); }
}

async function getCustomer(req, res, next) {
  try {
    const customer = await getCustomerById(req.params.id, { includeFinancials: req.user.role !== 'operations' });
    if (req.user.role !== 'admin' && customer.owner?.id !== req.user.id) {
      return next(makeError(errorCodes.FORBIDDEN, 'You are not allowed to view this customer record.', 403));
    }
    return res.json({ data: { customer } });
  } catch (error) { next(error); }
}

async function checkDuplicates(req, res, next) {
  try {
    const duplicates = await checkDuplicateCustomers(String(req.query.phone ?? ''), req.user);
    return res.json({ data: { duplicates } });
  } catch (error) { next(error); }
}

async function createCustomerRecord(req, res, next) {
  try {
    const input = req.body ?? {};
    if (typeof input.name !== 'string' || input.name.trim().length < 1) {
      return next(makeError(errorCodes.VALIDATION_ERROR, 'Customer name is required.'));
    }
    if (!String(input.phone ?? '').trim()) {
      return next(makeError(errorCodes.VALIDATION_ERROR, 'Customer phone number is required.'));
    }
    const ownerId = req.user.role === 'admin' ? undefined : req.user.id;
    const customer = await createCustomer(input, ownerId, req.user);
    return res.status(201).json({ data: { customer } });
  } catch (error) { next(error); }
}

async function patchCustomerRecord(req, res, next) {
  try {
    const existing = await getCustomerById(req.params.id);
    if (!['admin', 'manager', 'operations'].includes(req.user.role) && existing.owner?.id !== req.user.id) {
      return next(makeError(errorCodes.FORBIDDEN, 'You are not allowed to change this customer record.', 403));
    }
    const body = { ...(req.body ?? {}) };
    if (req.user.role === 'salesperson') { delete body.appLogin; delete body.appPassword; }
    const customer = await updateCustomer(req.params.id, body, req.user);
    return res.json({ data: { customer } });
  } catch (error) { next(error); }
}

async function getCustomerHistoryReport(req, res, next) {
  try {
    return res.json({ data: await getCustomerHistory(req.params.id, req.user) });
  } catch (error) { next(error); }
}

async function deleteCustomerRecord(req, res, next) {
  try {
    return res.json({ data: await deleteCustomer(req.params.id, req.user) });
  } catch (error) { next(error); }
}

async function getMergePreview(req, res, next) {
  try {
    const into = String(req.query?.into ?? '');
    if (!into) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the customer to merge into.');
    return res.json({ data: await mergePreview(req.params.id, into) });
  } catch (error) { next(error); }
}

async function postMerge(req, res, next) {
  try {
    const into = String(req.body?.intoId ?? '');
    if (!into) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the customer to merge into.');
    return res.json({ data: await mergeCustomers(req.params.id, into, req.user) });
  } catch (error) { next(error); }
}

export { getMergePreview, postMerge, getCustomerYears, checkDuplicates, getCustomerHistoryReport, getCustomers, getCustomer, createCustomerRecord, patchCustomerRecord, deleteCustomerRecord };
