
import { Op } from 'sequelize';
import { ConcertSettlement } from '../models/index.js';
import { refreshSettlement } from '../services/settlement.service.js';

let timer = null;

export const startSettlementJob = (intervalMs = 60 * 1000) => {
    if (timer) return;

    const run = async () => {
        try {
            const settlements = await ConcertSettlement.findAll({
                where: {
                    status: {
                        [Op.in]: ['waiting_period', 'disputed']
                    }
                },
                attributes: ['id'],
                limit: 200
            });

            for (const settlement of settlements) {
                try {
                    await refreshSettlement(settlement.id);
                } catch (err) {
                    console.error(
                        `[settlement] Failed #${settlement.id}:`,
                        err.message
                    );
                }
            }
        } catch (err) {
            console.error('[settlement job] Error:', err.message);
        }
    };

    run();
    timer = setInterval(run, intervalMs);
};

export const stopSettlementJob = () => {
    if (timer) clearInterval(timer);
    timer = null;
};
