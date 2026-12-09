
import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';

const ConcertSettlement = sequelize.define('ConcertSettlement', {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    concert_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
        unique: true
    },
    eo_id: {
        type: DataTypes.INTEGER,
        allowNull: false
    },
    gross_revenue: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0
    },
    refunded_amount: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0
    },
    eligible_revenue: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0
    },
    platform_fee_rate: {
        type: DataTypes.DECIMAL(5, 2),
        allowNull: false,
        defaultValue: 3.50
    },
    platform_fee_amount: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0
    },
    eo_net_amount: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: 0
    },
    concert_finished_at: {
        type: DataTypes.DATE,
        allowNull: false
    },
    release_available_at: {
        type: DataTypes.DATE,
        allowNull: false
    },
    status: {
        type: DataTypes.ENUM(
            'holding',
            'waiting_period',
            'ready_for_review',
            'approved',
            'processing',
            'paid',
            'disputed',
            'cancelled'
        ),
        allowNull: false,
        defaultValue: 'holding'
    },
    approved_by: {
        type: DataTypes.INTEGER,
        allowNull: true
    },
    approved_at: {
        type: DataTypes.DATE,
        allowNull: true
    },
    paid_at: {
        type: DataTypes.DATE,
        allowNull: true
    },
    payout_reference: {
        type: DataTypes.STRING(150),
        allowNull: true
    },
    admin_note: {
        type: DataTypes.TEXT,
        allowNull: true
    }
}, {
    tableName: 'concert_settlements',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
});

export default ConcertSettlement;
