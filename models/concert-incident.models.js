
import { DataTypes } from "sequelize";
import sequelize from "../config/database.js";

const ConcertIncident = sequelize.define("ConcertIncident", {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    concert_id: {
        type: DataTypes.INTEGER,
        allowNull: false
    },
    initiated_by: {
        type: DataTypes.INTEGER,
        allowNull: false
    },
    reason_type: {
        type: DataTypes.ENUM(
            "organizer_fault",
            "platform_fault",
            "force_majeure",
            "other"
        ),
        allowNull: false
    },
    reason: {
        type: DataTypes.TEXT,
        allowNull: false
    },
    resolution: {
        type: DataTypes.ENUM("cancelled", "rescheduled"),
        allowNull: false
    },
    refund_mode: {
        type: DataTypes.ENUM("none", "full", "partial"),
        allowNull: false,
        defaultValue: "none"
    },
    refund_percentage: {
        type: DataTypes.DECIMAL(5, 2),
        allowNull: true,
        defaultValue: null
    },
    previous_date: {
        type: DataTypes.DATE,
        allowNull: true
    },
    new_date: {
        type: DataTypes.DATE,
        allowNull: true
    },
    processing_status: {
        type: DataTypes.ENUM(
            "pending",
            "processing",
            "completed",
            "partial_failed"
        ),
        defaultValue: "pending",
        allowNull: false
    }
}, {
    tableName: "concert_incident",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at"
});

export default ConcertIncident;
