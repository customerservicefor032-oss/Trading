package com.goldsniper.pro.data.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(
    entities = [SignalEntity::class, ManualTradeEntity::class, SpreadTickEntity::class],
    version = 4,
    exportSchema = true,
)
abstract class JournalDatabase : RoomDatabase() {

    abstract fun signalDao(): SignalDao

    abstract fun manualTradeDao(): ManualTradeDao

    abstract fun spreadDao(): SpreadDao

    companion object {
        const val NAME = "gold_sniper_journal.db"

        @Volatile
        private var instance: JournalDatabase? = null

        fun get(context: Context): JournalDatabase = instance ?: synchronized(this) {
            instance ?: build(context.applicationContext).also { instance = it }
        }

        /**
         * @param mainThreadQueries réservé aux tests JVM (Robolectric) : en production les
         * requêtes passent par les exécuteurs Room, jamais par le thread principal.
         */
        fun build(
            context: Context,
            name: String = NAME,
            mainThreadQueries: Boolean = false,
        ): JournalDatabase {
            val builder = Room.databaseBuilder(context, JournalDatabase::class.java, name)
                .addMigrations(*Migrations.ALL)
            if (mainThreadQueries) builder.allowMainThreadQueries()
            return builder.build()
        }
    }
}
