import { Op, fn, col } from 'sequelize';
import { User, Concert, TicketTier, OrderTicket, OrderDetail, Ticket, Refund } from '../models/index.js';
import authService from '../services/auth.service.js';
import { success, error } from '../utils/response.js';
import { getPagination, paginated } from '../utils/pagination.js';
import { isEmail, missingFields } from '../utils/validate.js';
import { presentConcert, presentTier } from '../services/concert.service.js';


export const getAllUser = async (req, res) => {
    try {
        const { page, limit, offset } = getPagination(req.query);
        const where = { role: 'user' };
        if (req.query.search) {
            where[Op.or] = [
                { name: { [Op.like]: `%${req.query.search}%` } },
                { email: { [Op.like]: `%${req.query.search}%` } }
            ];
        }

        const { rows, count } = await User.findAndCountAll({
            where,
            attributes: { exclude: ['password'] },
            order: [['created_at', 'DESC']],
            limit,
            offset
        });
        return success(res, paginated(rows, count, page, limit), 'Users fetched');
    } catch (err) {
        return error(res, err.message, 500);
    }
};


export const getAdminConcertReport = async (req, res) => {
    try {
        const concert = await Concert.findByPk(req.params.id, {
            include: [
                {
                    model: User,
                    as: 'organizer',
                    attributes: ['id', 'name', 'email']
                }
            ]
        });

        if (!concert) {
            return error(res, 'Concert not found', 404);
        }

        const concertId = concert.id;

        const [
            tiers,
            ticketCounts,
            paid,
            tierRevenue,
            refundStats
        ] = await Promise.all([
            TicketTier.findAll({
                where: { concert_id: concertId },
                order: [['id', 'ASC']]
            }),

            Ticket.findAll({
                attributes: [
                    'ticket_tier_id',
                    'status',
                    [fn('COUNT', col('Ticket.id')), 'total']
                ],
                where: { concert_id: concertId },
                group: ['ticket_tier_id', 'status'],
                raw: true
            }),

            OrderTicket.findOne({
                attributes: [
                    [fn('COUNT', col('OrderTicket.id')), 'paid_orders'],
                    [
                        fn('COALESCE', fn('SUM', col('total_price')), 0),
                        'gross_revenue'
                    ]
                ],
                where: {
                    concert_id: concertId,
                    status: 'paid'
                },
                raw: true
            }),

            OrderDetail.findAll({
                attributes: [
                    'ticket_tier_id',
                    [
                        fn('COALESCE', fn('SUM', col('OrderDetail.subtotal')), 0),
                        'revenue'
                    ]
                ],
                include: [{
                    model: OrderTicket,
                    as: 'order',
                    attributes: [],
                    where: {
                        concert_id: concertId,
                        status: 'paid'
                    }
                }],
                group: ['OrderDetail.ticket_tier_id'],
                raw: true
            }),

            Refund.findAll({
                attributes: [
                    'status',
                    [fn('COUNT', col('Refund.id')), 'count'],
                    [
                        fn('COALESCE', fn('SUM', col('Refund.amount')), 0),
                        'amount'
                    ]
                ],
                include: [{
                    model: OrderTicket,
                    as: 'order',
                    attributes: [],
                    where: { concert_id: concertId },
                    required: true
                }],
                group: ['Refund.status'],
                raw: true
            })
        ]);

        const perTier = tiers.map((tier) => {
            const counts = {
                unused: 0,
                used: 0,
                cancelled: 0,
                refund_pending: 0,
                refunded: 0
            };

            ticketCounts
                .filter((item) => Number(item.ticket_tier_id) === tier.id)
                .forEach((item) => {
                    counts[item.status] = Number(item.total);
                });

            const presented = presentTier(tier);

            return {
                tier_id: tier.id,
                name: tier.name,
                price: Number(tier.price || 0),
                quota: Number(tier.quota || 0),
                held_or_sold: Number(tier.sold || 0),
                available: presented.available,

                tickets_issued: counts.unused + counts.used,
                checked_in: counts.used,
                not_checked_in: counts.unused,

                cancelled: counts.cancelled,
                refund_pending: counts.refund_pending,
                refunded: counts.refunded,

                revenue: Number(
                    tierRevenue.find(
                        (item) => Number(item.ticket_tier_id) === tier.id
                    )?.revenue || 0
                )
            };
        });

        const refunds = {
            requested: { count: 0, amount: 0 },
            processing: { count: 0, amount: 0 },
            succeeded: { count: 0, amount: 0 },
            failed: { count: 0, amount: 0 },
            rejected: { count: 0, amount: 0 }
        };

        refundStats.forEach((item) => {
            refunds[item.status] = {
                count: Number(item.count),
                amount: Number(item.amount)
            };
        });

        const grossRevenue = Number(paid?.gross_revenue || 0);
        const refundedAmount = refunds.succeeded.amount;
        const netRevenue = grossRevenue - refundedAmount;

        const ticketsIssued = perTier.reduce(
            (sum, tier) => sum + tier.tickets_issued,
            0
        );

        const checkedIn = perTier.reduce(
            (sum, tier) => sum + tier.checked_in,
            0
        );

        return success(res, {
            concert: concert.toJSON(),

            summary: {
                paid_orders: Number(paid?.paid_orders || 0),
                gross_revenue: grossRevenue,
                refunded_amount: refundedAmount,
                net_revenue: netRevenue,
                tickets_issued: ticketsIssued,
                checked_in: checkedIn,
                not_checked_in: ticketsIssued - checkedIn,
                refunded_tickets: perTier.reduce(
                    (sum, tier) => sum + tier.refunded, 0
                ),
                refund_pending_tickets: perTier.reduce(
                    (sum, tier) => sum + tier.refund_pending, 0
                )
            },

            refunds,
            tiers: perTier
        }, 'Admin concert report fetched');

    } catch (err) {
        console.error('ADMIN CONCERT REPORT ERROR:', err);
        return error(res, err.message, 500);
    }
};



// activate/deactive
export const statusUser = async (req, res) => {
    try {
        const user = await User.findOne({
            where: {id: req.params.id, role: 'user'}
        });

        if (!user) return error(res, 'User not found', 404);

        user.is_active = !user.is_active
        await user.save();

        const status = user.is_active ? 'activated' : 'deactivated' ;
        return success(res, {id: user.id, is_active: user.is_active}, `User ${status} Succesfully`)

    } catch (err) {
        return error(res, error.message, 500)
    }
}

export const getAllEO = async (req, res) => {
    try {
        const { page, limit, offset } = getPagination(req.query);
        const { rows, count } = await User.findAndCountAll({
            where: { role: 'event_organizer' },
            attributes: { exclude: ['password'] },
            order: [['created_at', 'DESC']],
            limit,
            offset
        });
        return success(res, paginated(rows, count, page, limit), 'Event Organizers fetched');
    } catch (err) {
        return error(res, err.message, 500);
    }
};

export const createEO = async (req, res) => {
    try {
        const body = req.body ?? {};
        const missing = missingFields(body, ['name', 'email', 'password']);
        if (missing.length) return error(res, `Missing fields: ${missing.join(', ')}`, 400);

        const email = String(body.email).trim().toLowerCase();
        if (!isEmail(email)) return error(res, 'Invalid email format', 400);
        if (String(body.password).length < 6) return error(res, 'Password must be at least 6 characters', 400);

        const exist = await User.findOne({ where: { email } });
        if (exist) return error(res, 'Email already registered', 400);

        const eo = await User.create({
            name: String(body.name).trim(),
            email,
            phone: body.phone ? String(body.phone).trim() : null,
            password: await authService.hashPassword(String(body.password)),
            role: 'event_organizer',
            is_active: true
        });

        return success(res, eo.toSafeJSON(), 'Event Organizer created', 201);
    } catch (err) {
        return error(res, err.message, 500);
    }
};


export const approveEO = async (req, res) => {
    try {
        const eo = await User.findOne({
            where : {id: req.params.id, role: 'event_organizer'}
        });

        if(!eo) return error(res, 'Event Organizer not found', 404)
        if(eo.is_active) return error(res, 'Event Organizer already approved', 400)
        
        eo.is_active = true;
        await eo.save();

        return success(res, {id: eo.id, is_active: eo.is_active}, 'Event Organizer Approved')

    } catch (err) {
        return error(res, error.message, 500)
    }
}

export const rejectEO = async (req, res) => {
    try {
        const eo = await User.findOne({
            where : {id: req.params.id, role: 'event_organizer'}
        });

        if(!eo) return error(res, 'Event Organizer not found', 404)
        if(!eo.is_active) return error(res, 'Event Organizer already inactive', 400)
        
        eo.is_active = false;
        await eo.save();

        return success(res, {id: eo.id, is_active: eo.is_active}, 'Event Organizer Rejected')
    } catch (err) {
        return error(res, error.message, 500)
    }
}

export const getAllConcert = async (req, res) => {
    try {
        const { page, limit, offset } = getPagination(req.query);
        const where = {};
        if (req.query.status) where.status = req.query.status;

        const { rows, count } = await Concert.findAndCountAll({
            where,
            include: [
                { model: User, as: 'organizer', attributes: ['id', 'name', 'email'] },
                { model: TicketTier, as: 'tiers', attributes: ['id', 'name', 'price', 'quota', 'sold'] }
            ],
            order: [['created_at', 'DESC']],
            distinct: true,
            limit,
            offset
        });
        return success(res, paginated(rows.map(presentConcert), count, page, limit), 'Concerts fetched successfully');
    } catch (err) {
        return error(res, err.message, 500);
    }
}

export const getConcertById = async (req, res) => {
    try {
        // admin sees every status (draft / published / cancelled)
        const concert = await Concert.findByPk(req.params.id, {
            include: [
                { model: User, as: 'organizer', attributes: ['id', 'name', 'email'] },
                { model: TicketTier, as: 'tiers' }
            ]
        });
        if (!concert) return error(res, 'Concert not found', 404);

        return success(res, presentConcert(concert), 'Concert fetched successfully');
    } catch (err) {
        return error(res, err.message, 500);
    }
};

export const removeConcert = async (req, res) => {
    try {
        const concert = await Concert.findByPk(req.params.id);
        if (!concert) return error(res, 'Concert not found', 404);

        const paidOrder = await OrderTicket.findOne({
            where: { concert_id: concert.id, status: 'paid' }
        });
        if (paidOrder) return error(res, 'Cannot delete a concert that has paid orders', 409);

        await concert.destroy();
        return success(res, null, 'Concert removed successfully');
    } catch (err) {
        return error(res, err.message, 500);
    }
};

export const getAllOrders = async (req, res) => {
    try {
        const { page, limit, offset } = getPagination(req.query);
        const where = {};
        if (req.query.status) where.status = req.query.status;

        const { rows, count } = await OrderTicket.findAndCountAll({
            where,
            include: [
                { model: User, as: 'user', attributes: ['id', 'name', 'email'] },
                { model: Concert, as: 'concert', attributes: ['id', 'title'] }
            ],
            order: [['created_at', 'DESC']],
            limit,
            offset
        });
        return success(res, paginated(rows, count, page, limit), 'Orders fetched');
    } catch (err) {
        return error(res, err.message, 500);
    }
};

export const getDashboard = async (req, res) => {
    try {
        const [users, organizers, concertsByStatus, paid, ticketsIssued, ticketsUsed] = await Promise.all([
            User.count({ where: { role: 'user' } }),
            User.count({ where: { role: 'event_organizer' } }),
            Concert.findAll({ attributes: ['status', [fn('COUNT', col('id')), 'total']], group: ['status'], raw: true }),
            OrderTicket.findOne({
                attributes: [
                    [fn('COUNT', col('id')), 'paid_orders'],
                    [fn('COALESCE', fn('SUM', col('total_price')), 0), 'revenue']
                ],
                where: { status: 'paid' },
                raw: true
            }),
            Ticket.count({ where: { status: { [Op.ne]: 'cancelled' } } }),
            Ticket.count({ where: { status: 'used' } })
        ]);

        const concerts = { draft: 0, published: 0, cancelled: 0 };
        concertsByStatus.forEach((c) => { concerts[c.status] = Number(c.total); });

        return success(res, {
            users,
            event_organizers: organizers,
            concerts,
            paid_orders: Number(paid.paid_orders),
            revenue: Number(paid.revenue),
            tickets_issued: ticketsIssued,
            tickets_checked_in: ticketsUsed
        }, 'Dashboard fetched');
    } catch (err) {
        return error(res, err.message, 500);
    }
};
