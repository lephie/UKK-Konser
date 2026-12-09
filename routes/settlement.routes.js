
import express from 'express';
import { authMiddleware } from '../middleware/auth.js';
import roleMiddleware from '../middleware/role.js';

import { getAllSettlements, getSettlementById, adminFinishConcert, adminRefreshSettlement,
    adminApproveSettlement, adminMarkSettlementPaid, 
    getMySettlements, getMySettlementById} from '../controllers/settlement.controller.js';

const router = express.Router();

// ADMIN
router.use('/admin', authMiddleware, roleMiddleware('superadmin'));
router.get('/admin/settlements', getAllSettlements);
router.get('/admin/settlements/:id', getSettlementById);

router.post('/admin/concerts/:concertId/finish', adminFinishConcert);
router.post('/admin/settlements/:id/refresh', adminRefreshSettlement);
router.post('/admin/settlements/:id/approve', adminApproveSettlement);
router.post('/admin/settlements/:id/mark-paid', adminMarkSettlementPaid);

// EO
router.use('/eo', authMiddleware, roleMiddleware('event_organizer'));
router.get('/eo/settlements', getMySettlements);
router.get('/eo/settlements/:id', getMySettlementById);

export default router;
