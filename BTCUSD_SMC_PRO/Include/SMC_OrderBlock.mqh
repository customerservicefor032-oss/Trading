//+------------------------------------------------------------------+
//|                                               SMC_OrderBlock.mqh |
//|      Order Blocks : derniere bougie opposee avant l'impulsion.   |
//|                                                                  |
//|      OB haussier : derniere bougie baissiere avant la cassure    |
//|                    haussiere.                                    |
//|      OB baissier : derniere bougie haussiere avant la cassure    |
//|                    baissiere.                                    |
//|      Zone = [low, high] de cette bougie.                         |
//+------------------------------------------------------------------+
#ifndef __SMC_ORDERBLOCK_MQH__
#define __SMC_ORDERBLOCK_MQH__

#include "SMC_Types.mqh"

//+------------------------------------------------------------------+
//| Cherche l'Order Block a l'origine d'une cassure                  |
//| bosBar : barre de la cassure (index en serie)                    |
//| dir    : +1 haussier, -1 baissier                                |
//+------------------------------------------------------------------+
bool SMC_FindOrderBlock(const double &open[], const double &high[],
                        const double &low[], const double &close[],
                        const int total, const int bosBar, const int dir,
                        const int maxLook, SMC_Zone &z)
  {
   SMC_ZoneReset(z);
   if(dir == 0 || bosBar < 1 || bosBar >= total) return false;

   int limit = maxLook;
   if(limit > total - bosBar - 1) limit = total - bosBar - 1;

   for(int k = 1; k <= limit; k++)
     {
      int j = bosBar + k;                    // barres plus anciennes
      if(j >= total - 1) break;

      bool bearish = (close[j] < open[j]);
      bool bullish = (close[j] > open[j]);

      if(dir > 0 && bearish)
        {
         z.top = high[j];
         z.bot = low[j];
         z.bar = j;
         z.valid = true;
         z.fresh = true;
         z.mitigated = false;
         return true;
        }
      if(dir < 0 && bullish)
        {
         z.top = high[j];
         z.bot = low[j];
         z.bar = j;
         z.valid = true;
         z.fresh = true;
         z.mitigated = false;
         return true;
        }
     }
   return false;
  }

//+------------------------------------------------------------------+
//| Met a jour l'etat d'une zone a partir des barres plus recentes   |
//| fromBar : barre la plus recente a examiner (0 = courante)        |
//| La barre 0 n'est jamais utilisee : seule une cloture invalide.   |
//+------------------------------------------------------------------+
void SMC_UpdateZone(SMC_Zone &z, const double &high[], const double &low[],
                    const double &close[], const int total, const int dir,
                    const int fromBar)
  {
   if(!z.valid || z.bar < 0) return;

   // La fraicheur se mesure a partir de la cassure, pas a partir de la
   // bougie de l'Order Block : sinon les bougies d'impulsion qui suivent
   // l'OB recouvrent sa zone et le rendent "non frais" immediatement.
   int from = fromBar - 1;
   if(from < 1) from = 1;                    // on ignore la barre en cours

   for(int i = from; i >= 1; i--)
     {
      if(i >= total) continue;
      if(high[i] >= z.bot && low[i] <= z.top) z.fresh = false;
      if(dir > 0 && close[i] < z.bot) { z.mitigated = true; z.valid = false; break; }
      if(dir < 0 && close[i] > z.top) { z.mitigated = true; z.valid = false; break; }
     }
  }

//+------------------------------------------------------------------+
//| Le prix est-il dans la zone ?                                    |
//+------------------------------------------------------------------+
bool SMC_ZoneContains(const SMC_Zone &z, const double price)
  {
   if(!z.valid) return false;
   return (price >= z.bot && price <= z.top);
  }

//+------------------------------------------------------------------+
//| Deux zones se recouvrent-elles ?                                 |
//+------------------------------------------------------------------+
bool SMC_ZonesOverlap(const SMC_Zone &a, const SMC_Zone &b)
  {
   if(!a.valid || !b.valid) return false;
   if(a.top < b.bot) return false;
   if(b.top < a.bot) return false;
   return true;
  }

//+------------------------------------------------------------------+
//| Milieu d'une zone                                                |
//+------------------------------------------------------------------+
double SMC_ZoneMid(const SMC_Zone &z)
  {
   if(!z.valid) return 0.0;
   return (z.top + z.bot) * 0.5;
  }

#endif // __SMC_ORDERBLOCK_MQH__
//+------------------------------------------------------------------+
