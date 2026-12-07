import express from "express";
import authMiddleware from "../middleware/auth.js";
import roleMiddleware from "../middleware/role.js";
import eoApproved from "../middleware/eoApproved.js";

import {
    requestRefund,
    getMyRefunds,
    getOrganizerRefunds,
    approveRefund,
    rejectRefund,
    organizerRefund,
    refundAllConcertTickets,
    getRefundableOrderTickets
} from "../controllers/refund.controller.js";

const router = express.Router();

// Customer routes
router.post(
    "/orders/:id/refund-request",
    authMiddleware,
    roleMiddleware("user"),
    requestRefund
);

router.get(
    "/orders/:id/refunds",
    authMiddleware,
    roleMiddleware("user"),
    getMyRefunds
);

// EO routes
router.get(
    "/eo/refunds",
    authMiddleware,
    roleMiddleware("event_organizer"),
    eoApproved,
    getOrganizerRefunds
);

router.post(
    "/eo/refunds/:id/approve",
    authMiddleware,
    roleMiddleware("event_organizer"),
    eoApproved,
    approveRefund
);

router.post(
    "/eo/refunds/:id/reject",
    authMiddleware,
    roleMiddleware("event_organizer"),
    eoApproved,
    rejectRefund
);

router.post(
    "/eo/orders/:id/refund",
    authMiddleware,
    roleMiddleware("event_organizer"),
    eoApproved,
    organizerRefund
);

router.post(
    "/eo/concerts/:id/refund-all",
    authMiddleware,
    roleMiddleware("event_organizer"),
    eoApproved,
    refundAllConcertTickets
);

router.get(
    "/eo/orders/:id/refundable-tickets",
    authMiddleware,
    roleMiddleware("event_organizer"),
    eoApproved,
    getRefundableOrderTickets
);

export default router;