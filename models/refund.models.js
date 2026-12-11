import { DataTypes } from "sequelize";
import sequelize from "../config/database.js";

const Refund = sequelize.define("Refund", {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    order_id: {
        type: DataTypes.INTEGER,
        allowNull: false
    },
    source: {
        type: DataTypes.ENUM("customer", "organizer"),
        allowNull: false
    },
    requested_by: {
        type: DataTypes.INTEGER,
        allowNull: false
    },
    reviewed_by: {
        type: DataTypes.INTEGER,
        allowNull: true
    },
    amount: {
        type: DataTypes.DECIMAL(12, 2),
        allowNull: false
    },
    reason: {
        type: DataTypes.STRING(255),
        allowNull: false
    },
    refund_key: {
        type: DataTypes.STRING(100),
        allowNull: false,
        unique: true
    },
    status: {
        type: DataTypes.ENUM(
            "requested",
            "processing",
            "succeeded",
            "failed",
            "rejected"
        ),
        allowNull: false,
        defaultValue: "requested"
    },
    midtrans_refund_id: {
        type: DataTypes.STRING(100),
        allowNull: true
    },
    failure_reason: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    processed_at: {
        type: DataTypes.DATE,
        allowNull: true
    },
    bank_confirmed_at: {
        type: DataTypes.DATE,
        allowNull: true
    },
    incident_id: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
            model: "concert_incident",
            key: "id"
        }
    },
}, {
    tableName: "refund",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at"
});

export default Refund;