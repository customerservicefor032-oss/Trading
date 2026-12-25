//+------------------------------------------------------------------+
//|                                                   SMC_Alerts.mqh |
//|      Alertes BUY / SELL confirmees.                              |
//|      Une seule alerte par configuration, jamais sur barre        |
//|      non cloturee, jamais sur signal invalide.                   |
//+------------------------------------------------------------------+
#ifndef __SMC_ALERTS_MQH__
#define __SMC_ALERTS_MQH__

#include "SMC_Types.mqh"
#include "SMC_Signal.mqh"

//+------------------------------------------------------------------+
//| Construit le texte de l'alerte                                   |
//+------------------------------------------------------------------+
string SMC_AlertText(const string symbol, const string tf, const int dir,
                     const string trend, const double entry, const double sl,
                     const double tp1, const double tp2)
  {
   string head = (dir > 0) ? "BTCUSD BUY CONFIRMED" : "BTCUSD SELL CONFIRMED";
   string s = "";
   s += head + "\n";
   s += "Symbol: " + symbol + "\n";
   s += "Timeframe: " + tf + "\n";
   s += "Trend: " + trend + "\n";
   s += "SMC: CONFIRMED\n";
   s += "EMA: CONFIRMED\n";
   s += "RSI: CONFIRMED\n";
   s += StringFormat("Entry: %.2f\n", entry);
   s += StringFormat("SL: %.2f\n", sl);
   s += StringFormat("TP1: %.2f\n", tp1);
   s += StringFormat("TP2: %.2f\n", tp2);
   return s;
  }

//+------------------------------------------------------------------+
//| Envoie l'alerte sur les canaux demandes                          |
//+------------------------------------------------------------------+
void SMC_FireAlert(const string text, const bool popup, const bool push,
                   const bool sound, const string soundFile)
  {
   if(popup) Alert(text);
   if(push)  SendNotification(text);
   if(sound && soundFile != "")
      PlaySound(soundFile);
  }

#endif // __SMC_ALERTS_MQH__
//+------------------------------------------------------------------+
