package com.goldsniper.pro.data.db

import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

/**
 * Migrations explicites, testées sur une vraie base SQLite.
 *
 * v1 → v2 : ajout de la provenance des cotations, de la date de mise à jour du statut,
 * du résultat en R et de la table des positions réelles.
 */
object Migrations {

    /**
     * v3 → v4 : volume clôturé sur les positions réelles, pour les clôtures partielles.
     * Les positions existantes gardent 0 : aucune donnée n'est réinterprétée.
     */
    val MIGRATION_3_4 = object : Migration(3, 4) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL(
                "ALTER TABLE `manual_trades` ADD COLUMN `closed_volume_lots` REAL NOT NULL DEFAULT 0"
            )
        }
    }

    val MIGRATION_1_2 = object : Migration(1, 2) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL(
                "ALTER TABLE `signals` ADD COLUMN `quote_source` TEXT NOT NULL " +
                    "DEFAULT 'Deriv Options - API publique'"
            )
            db.execSQL(
                "ALTER TABLE `signals` ADD COLUMN `status_updated_at` INTEGER NOT NULL DEFAULT 0"
            )
            db.execSQL("ALTER TABLE `signals` ADD COLUMN `result_r` REAL")
            db.execSQL("ALTER TABLE `signals` ADD COLUMN `closed_at` INTEGER")
            db.execSQL(
                "CREATE TABLE IF NOT EXISTS `manual_trades` (" +
                    "`id` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, " +
                    "`signal_id` INTEGER, " +
                    "`symbol` TEXT NOT NULL, " +
                    "`direction` TEXT NOT NULL, " +
                    "`entry_price` REAL NOT NULL, " +
                    "`stop_loss` REAL NOT NULL, " +
                    "`volume_lots` REAL NOT NULL, " +
                    "`opened_at` INTEGER NOT NULL, " +
                    "`exit_price` REAL, " +
                    "`closed_at` INTEGER, " +
                    "`result_r` REAL, " +
                    "`note` TEXT, " +
                    "FOREIGN KEY(`signal_id`) REFERENCES `signals`(`id`) " +
                    "ON UPDATE NO ACTION ON DELETE SET NULL)"
            )
            db.execSQL(
                "CREATE INDEX IF NOT EXISTS `index_manual_trades_signal_id` ON `manual_trades` (`signal_id`)"
            )
        }
    }

    /**
     * v2 → v3 : table de collecte du spread, indépendante du journal.
     * Aucune table existante n'est touchée : la migration ne peut pas altérer un signal.
     */
    val MIGRATION_2_3 = object : Migration(2, 3) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL(
                "CREATE TABLE IF NOT EXISTS `spread_ticks` (" +
                    "`id` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, " +
                    "`epoch_seconds` INTEGER NOT NULL, " +
                    "`received_at_ms` INTEGER NOT NULL, " +
                    "`bid` REAL NOT NULL, " +
                    "`ask` REAL NOT NULL, " +
                    "`spread` REAL NOT NULL, " +
                    "`mid` REAL NOT NULL, " +
                    "`atr_m5` REAL, " +
                    "`session_ny` TEXT NOT NULL, " +
                    "`quote_age_seconds` INTEGER NOT NULL, " +
                    "`ws_state` TEXT NOT NULL, " +
                    "`symbol` TEXT NOT NULL)"
            )
            db.execSQL(
                "CREATE UNIQUE INDEX IF NOT EXISTS `index_spread_ticks_epoch_seconds_bid_ask` " +
                    "ON `spread_ticks` (`epoch_seconds`, `bid`, `ask`)"
            )
            db.execSQL(
                "CREATE INDEX IF NOT EXISTS `index_spread_ticks_epoch_seconds` " +
                    "ON `spread_ticks` (`epoch_seconds`)"
            )
            db.execSQL(
                "CREATE INDEX IF NOT EXISTS `index_spread_ticks_session_ny` " +
                    "ON `spread_ticks` (`session_ny`)"
            )
        }
    }

    val ALL = arrayOf(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4)
}
