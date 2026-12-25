//+------------------------------------------------------------------+
//|                                                SMC_Liquidity.mqh |
//|      Liquidity Sweeps : prise de liquidite puis retour.          |
//|                                                                  |
//|      Sweep haussier : meche sous un swing low confirme, puis     |
//|                       cloture au-dessus de ce niveau.            |
//|      Sweep baissier : meche au-dessus d'un swing high confirme,  |
//|                       puis cloture en dessous.                   |
//+------------------------------------------------------------------+
#ifndef __SMC_LIQUIDITY_MQH__
#define __SMC_LIQUIDITY_MQH__

#include "SMC_Types.mqh"
#include "SMC_Swing.mqh"

//+------------------------------------------------------------------+
//| Cherche un sweep dans les maxBars dernieres barres cloturees     |
//| dir : +1 sweep haussier, -1 sweep baissier                       |
//| Renvoie la barre du sweep et le niveau balaye.                   |
//+------------------------------------------------------------------+
bool SMC_FindSweep(const double &high[], const double &low[], const double &close[],
                   const int total, const SMC_SwingSet &s, const int dir,
                   const int maxBars, int &sweepBar, double &sweepLevel)
  {
   sweepBar = -1;
   sweepLevel = 0.0;
   if(dir == 0 || total < 4) return false;

   int limit = maxBars;
   if(limit > total - 2) limit = total - 2;

   for(int i = 1; i <= limit; i++)
     {
      if(dir > 0)
        {
         for(int k = 0; k < s.nLows; k++)
           {
            double lvl = s.lows[k].price;
            if(s.lows[k].bar <= i) continue;         // doit etre anterieur
            if(low[i] < lvl && close[i] > lvl)
              {
               sweepBar = i;
               sweepLevel = lvl;
               return true;
              }
           }
        }
      else
        {
         for(int k = 0; k < s.nHighs; k++)
           {
            double lvl = s.highs[k].price;
            if(s.highs[k].bar <= i) continue;
            if(high[i] > lvl && close[i] < lvl)
              {
               sweepBar = i;
               sweepLevel = lvl;
               return true;
              }
           }
        }
     }
   return false;
  }

//+------------------------------------------------------------------+
//| Les deux cotes ont-ils ete balayes ? Indecision : on rejette.    |
//+------------------------------------------------------------------+
bool SMC_SweepAmbiguous(const double &high[], const double &low[], const double &close[],
                        const int total, const SMC_SwingSet &s,
                        const int maxBars, const int bar)
  {
   if(bar < 1 || bar >= total) return false;

   for(int k = 0; k < s.nLows; k++)
     {
      double lvl = s.lows[k].price;
      if(s.lows[k].bar <= bar) continue;
      if(low[bar] < lvl && close[bar] > lvl)
        {
         for(int m = 0; m < s.nHighs; m++)
           {
            double lvl2 = s.highs[m].price;
            if(s.highs[m].bar <= bar) continue;
            if(high[bar] > lvl2 && close[bar] < lvl2) return true;
           }
        }
     }
   return false;
  }

#endif // __SMC_LIQUIDITY_MQH__
//+------------------------------------------------------------------+
