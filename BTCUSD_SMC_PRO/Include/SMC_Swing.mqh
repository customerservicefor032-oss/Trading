//+------------------------------------------------------------------+
//|                                                    SMC_Swing.mqh |
//|      Detection des pivots et de la structure HH / HL / LH / LL   |
//|                                                                  |
//|      Anti-repaint : un pivot en i n'est retenu que si i-span >= 0 |
//|      c'est-a-dire apres la cloture des span barres suivantes.     |
//+------------------------------------------------------------------+
#ifndef __SMC_SWING_MQH__
#define __SMC_SWING_MQH__

#include "SMC_Types.mqh"

//+------------------------------------------------------------------+
//| Vrai si high[i] est un sommet local sur span barres de chaque cote|
//+------------------------------------------------------------------+
bool SMC_IsSwingHigh(const double &high[], const int total, const int i, const int span)
  {
   if(span < 1) return false;
   if(i < span) return false;              // barres futures interdites
   if(i + span >= total) return false;
   for(int k = 1; k <= span; k++)
     {
      if(high[i] <= high[i - k]) return false;
      if(high[i] <= high[i + k]) return false;
     }
   return true;
  }

//+------------------------------------------------------------------+
//| Vrai si low[i] est un creux local sur span barres de chaque cote |
//+------------------------------------------------------------------+
bool SMC_IsSwingLow(const double &low[], const int total, const int i, const int span)
  {
   if(span < 1) return false;
   if(i < span) return false;
   if(i + span >= total) return false;
   for(int k = 1; k <= span; k++)
     {
      if(low[i] >= low[i - k]) return false;
      if(low[i] >= low[i + k]) return false;
     }
   return true;
  }

//+------------------------------------------------------------------+
//| Remet l'ensemble des swings a zero                               |
//+------------------------------------------------------------------+
void SMC_SwingReset(SMC_SwingSet &s)
  {
   s.nHighs = 0;
   s.nLows = 0;
   s.hh = false;
   s.hl = false;
   s.lh = false;
   s.ll = false;
   s.structure = 0;
  }

//+------------------------------------------------------------------+
//| Classe HH / HL / LH / LL sur les deux derniers swings            |
//| highs[0] et lows[0] sont les plus recents.                       |
//+------------------------------------------------------------------+
void SMC_SwingClassify(SMC_SwingSet &s)
  {
   if(s.nHighs >= 2)
     {
      if(s.highs[0].price > s.highs[1].price) s.hh = true;
      else if(s.highs[0].price < s.highs[1].price) s.lh = true;
     }
   if(s.nLows >= 2)
     {
      if(s.lows[0].price > s.lows[1].price) s.hl = true;
      else if(s.lows[0].price < s.lows[1].price) s.ll = true;
     }

   if(s.hh && s.hl)      s.structure = 1;
   else if(s.lh && s.ll) s.structure = -1;
   else                  s.structure = 0;
  }

//+------------------------------------------------------------------+
//| Parcourt les barres et enregistre les pivots confirmes           |
//| Les tableaux doivent etre en serie (index 0 = barre courante).   |
//+------------------------------------------------------------------+
void SMC_SwingScan(SMC_SwingSet &s, const double &high[], const double &low[],
                   const datetime &time[], const int total,
                   const int span, const int maxBars)
  {
   SMC_SwingReset(s);
   if(span < 1 || total < span * 2 + 2) return;

   int limit = total - span - 1;
   if(maxBars > 0 && limit > maxBars) limit = maxBars;
   if(limit < span) return;

   for(int i = span; i <= limit; i++)
     {
      if(s.nHighs < SMC_MAX_SWING && SMC_IsSwingHigh(high, total, i, span))
        {
         s.highs[s.nHighs].bar = i;
         s.highs[s.nHighs].time = time[i];
         s.highs[s.nHighs].price = high[i];
         s.highs[s.nHighs].isHigh = true;
         s.nHighs++;
        }
      if(s.nLows < SMC_MAX_SWING && SMC_IsSwingLow(low, total, i, span))
        {
         s.lows[s.nLows].bar = i;
         s.lows[s.nLows].time = time[i];
         s.lows[s.nLows].price = low[i];
         s.lows[s.nLows].isHigh = false;
         s.nLows++;
        }
     }

   SMC_SwingClassify(s);
  }

//+------------------------------------------------------------------+
//| Dernier sommet confirme plus ancien que la barre i               |
//| Renvoie 0 si aucun. Sert aux tests de cassure.                   |
//+------------------------------------------------------------------+
double SMC_LastHighBefore(const SMC_SwingSet &s, const int i)
  {
   for(int k = 0; k < s.nHighs; k++)
      if(s.highs[k].bar > i) return s.highs[k].price;
   return 0.0;
  }

//+------------------------------------------------------------------+
//| Dernier creux confirme plus ancien que la barre i                |
//+------------------------------------------------------------------+
double SMC_LastLowBefore(const SMC_SwingSet &s, const int i)
  {
   for(int k = 0; k < s.nLows; k++)
      if(s.lows[k].bar > i) return s.lows[k].price;
   return 0.0;
  }

#endif // __SMC_SWING_MQH__
//+------------------------------------------------------------------+
