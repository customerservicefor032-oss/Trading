//+------------------------------------------------------------------+
//|                                                  SMC_Filters.mqh |
//|      Filtres techniques : EMA 50/200 H1, RSI M15 et M5,          |
//|      momentum. Toutes les lectures se font sur barre cloturee.   |
//|                                                                  |
//|      Ce module ne produit aucun signal : il renvoie seulement    |
//|      l'etat des filtres.                                         |
//+------------------------------------------------------------------+
#ifndef __SMC_FILTERS_MQH__
#define __SMC_FILTERS_MQH__

#include "SMC_Types.mqh"

//+------------------------------------------------------------------+
//| Lecture securisee d'un buffer d'indicateur                       |
//| Renvoie false si le handle est invalide ou la donnee absente.    |
//+------------------------------------------------------------------+
bool SMC_ReadValue(const int handle, const int shift, double &value)
  {
   value = 0.0;
   if(handle == INVALID_HANDLE) return false;

   double buf[1];
   int copied = CopyBuffer(handle, 0, shift, 1, buf);
   if(copied != 1) return false;
   if(!MathIsValidNumber(buf[0])) return false;
   if(buf[0] == 0.0) return false;

   value = buf[0];
   return true;
  }

//+------------------------------------------------------------------+
//| Verifie que les barres superieures sont bien terminees avant     |
//| la barre de decision. Empeche tout usage d'une bougie ouverte.   |
//+------------------------------------------------------------------+
bool SMC_MtfSyncOk(const string symbol)
  {
   datetime tH1  = iTime(symbol, PERIOD_H1,  1);
   datetime tM15 = iTime(symbol, PERIOD_M15, 1);
   datetime tM5  = iTime(symbol, PERIOD_M5,  1);
   if(tH1 <= 0 || tM15 <= 0 || tM5 <= 0) return false;

   datetime closeM5 = tM5 + PeriodSeconds(PERIOD_M5);
   if(tH1  + PeriodSeconds(PERIOD_H1)  > closeM5) return false;
   if(tM15 + PeriodSeconds(PERIOD_M15) > closeM5) return false;
   return true;
  }

//+------------------------------------------------------------------+
//| Calcule le biais H1 et les filtres RSI / momentum                |
//| Toutes les valeurs sont lues a partir du shift 1.                |
//+------------------------------------------------------------------+
void SMC_ComputeFilters(SMC_Filters &f,
                        const int ema50H, const int ema200H,
                        const int rsiM15H, const int rsiM5H,
                        const double &closeM5[], const int totalM5,
                        const int slopeBars,
                        const double rsiBuyMin, const double rsiBuyMax,
                        const double rsiSellMin, const double rsiSellMax)
  {
   f.ema50Above200 = false;
   f.ema50Slope = false;
   f.rsiM15Ok = false;
   f.rsiM5Ok = false;
   f.momentumOk = false;
   f.ema50 = 0.0;
   f.ema200 = 0.0;
   f.rsiM15 = 0.0;
   f.rsiM5 = 0.0;
   f.bias = 0;
   f.dataOk = false;

   //--- EMA H1 sur barres cloturees
   double e50 = 0.0, e200 = 0.0, e50old = 0.0;
   if(!SMC_ReadValue(ema50H, 1, e50)) return;
   if(!SMC_ReadValue(ema200H, 1, e200)) return;
   if(!SMC_ReadValue(ema50H, 1 + slopeBars, e50old)) return;

   f.ema50 = e50;
   f.ema200 = e200;

   bool up = (e50 > e200) && (e50 > e50old);
   bool dn = (e50 < e200) && (e50 < e50old);

   if(up)      { f.bias = 1;  f.ema50Above200 = true;  f.ema50Slope = true; }
   else if(dn) { f.bias = -1; f.ema50Above200 = false; f.ema50Slope = true; }
   else        { f.bias = 0;  f.ema50Slope = false; }

   //--- RSI sur barres cloturees
   double r15 = 0.0, r5 = 0.0;
   bool r15ok = SMC_ReadValue(rsiM15H, 1, r15);
   bool r5ok  = SMC_ReadValue(rsiM5H, 1, r5);
   if(r15ok) f.rsiM15 = r15;
   if(r5ok)  f.rsiM5 = r5;

   // Un echec de lecture ne doit jamais etre presente comme une condition
   // non remplie : dataOk distingue l'absence de donnees du refus.
   f.dataOk = (f.ema50 > 0.0 && f.ema200 > 0.0 && r15ok && r5ok);

   if(f.bias > 0)
     {
      f.rsiM15Ok = (f.rsiM15 > rsiBuyMin && f.rsiM15 < rsiBuyMax);
      f.rsiM5Ok  = (f.rsiM5  > rsiBuyMin && f.rsiM5  < rsiBuyMax);
     }
   else if(f.bias < 0)
     {
      f.rsiM15Ok = (f.rsiM15 < rsiSellMax && f.rsiM15 > rsiSellMin);
      f.rsiM5Ok  = (f.rsiM5  < rsiSellMax && f.rsiM5  > rsiSellMin);
     }

   //--- momentum M5 sur barres cloturees
   if(totalM5 > slopeBars + 1)
     {
      if(f.bias > 0)
         f.momentumOk = (closeM5[1] > closeM5[1 + slopeBars]);
      else if(f.bias < 0)
         f.momentumOk = (closeM5[1] < closeM5[1 + slopeBars]);
     }
  }

//+------------------------------------------------------------------+
//| Libelle du biais                                                |
//+------------------------------------------------------------------+
string SMC_BiasText(const int bias)
  {
   if(bias > 0) return "HAUSSIER";
   if(bias < 0) return "BAISSIER";
   return "NEUTRE";
  }

#endif // __SMC_FILTERS_MQH__
//+------------------------------------------------------------------+
