package com.goldsniper.pro.domain

/** Symbole tel que publié par la source, après découverte via active_symbols. */
data class SymbolInfo(
    val symbol: String,
    val displayName: String,
    val market: String? = null,
    val submarket: String? = null,
    val isOpen: Boolean = false,
)
