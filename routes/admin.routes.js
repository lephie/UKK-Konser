
import { authMiddleware } from '../middleware/auth.js';
import roleMiddleware from '../middleware/role.js';
import { approveEO, createEO, getAdminConcertReport, getAllConcert, getAllEO, getAllOrders, getAllUser, getConcertById, getDashboard, rejectEO, removeConcert, statusUser } from '../controllers/admin.controller.js';
import express from 'express';
import {
    getEOApplications,
    approveEOApplication,
    rejectEOApplication
} from '../controllers/eoApplications.controller.js';
import { resolveConcertIncident } from "../controllers/concertIncident.controller.js";


const router = express.Router()

router.use(authMiddleware);
router.use(roleMiddleware('superadmin'));

router.get('/dashboard', getDashboard);

router.get('/users', getAllUser);
router.patch('/users/:id/status', statusUser);

router.get('/eo', getAllEO);
router.post('/eo', createEO);
router.patch('/eo/:id/approve', approveEO);
router.patch('/eo/:id/reject', rejectEO);
router.get('/eo-applications', getEOApplications);

router.patch(
    '/eo-applications/:id/approve',
    approveEOApplication
);

router.patch(
    '/eo-applications/:id/reject',
    rejectEOApplication
);

router.get('/concert', getAllConcert);
router.get('/concert/:id', getConcertById);
router.delete('/concert/:id', removeConcert);
router.get('/concert/:id/report', getAdminConcertReport)

router.get('/orders', getAllOrders);

router.post(
    '/concert/:id/resolve',
    resolveConcertIncident
);

export default router
