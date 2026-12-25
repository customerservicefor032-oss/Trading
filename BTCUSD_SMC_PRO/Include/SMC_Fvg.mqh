//+------------------------------------------------------------------+
//|                                                      SMC_Fvg.mqh |
//|      Fair Value Gaps : desequilibre sur trois bougies.           |
//|                                                                  |
//|      FVG haussier en i : low[i] > high[i+2]                      |
//|                          zone = [high[i+2], low[i]]              |
//|      FVG baissier en i : high[i] < low[i+2]                      |
//|                          zone = [high[i], low[i+2]]              |
//|                                                                  |
//|      Un FVG n'est connu qu'a la cloture de la barre i.           |
//+------------------------------------------------------------------+
#ifndef __SMC_FVG_MQH__
#define __SMC_FVG_MQH__

#include "SMC_Types.mqh"

//+------------------------------------------------------------------+
//| Cherche le FVG le plus recent depuis fromBar                     |
//| dir : +1 haussier, -1 baissier                                   |
//+------------------------------------------------------------------+
bool SMC_FindFvg(const double &high[], const double &low[],
                 const int total, const int fromBar, const int dir,
                 const int maxLook, SMC_Zone &z)
  {
   SMC_ZoneReset(z);
   if(dir == 0 || total < 4) return false;

   int start = fromBar;
   if(start < 1) start = 1;

   for(int k = 0; k < maxLook; k++)
     {
      int i = start + k;
      if(i + 2 >= total) break;

      if(dir > 0 && low[i] > high[i + 2])
        {
         z.bot = high[i + 2];
         z.top = low[i];
         z.bar = i;
         z.valid = true;
         z.fresh = true;
         z.fill = 0.0;
         return true;
        }
      if(dir < 0 && high[i] < low[i + 2])
        {
         z.bot = high[i];
         z.top = low[i + 2];
         z.bar = i;
         z.valid = true;
         z.fresh = true;
         z.fill = 0.0;
         return true;
        }
     }
   return false;
  }

//+------------------------------------------------------------------+
//| Met a jour le taux de remplissage d'un FVG                       |
//| Remplissage 1.0 = gap entierement comble.                        |
//+------------------------------------------------------------------+
void SMC_UpdateFvgFill(SMC_Zone &z, const double &high[], const double &low[],
                       const int total, const int dir)
  {
   if(!z.valid || z.bar < 0) return;

   double size = z.top - z.bot;
   if(size <= 0.0) { z.valid = false; return; }

   int from = z.bar - 1;
   if(from < 1) from = 1;

   double worst = 0.0;                       // profondeur maximale atteinte
   for(int i = from; i >= 1; i--)
     {
      if(i >= total) continue;
      if(dir > 0)
        {
         double depth = z.top - low[i];
         if(depth > worst) worst = depth;
        }
      else
        {
         double depth = high[i] - z.bot;
         if(depth > worst) worst = depth;
        }
     }

   z.fill = worst / size;
   if(z.fill < 0.0) z.fill = 0.0;
   if(z.fill > 1.0) z.fill = 1.0;
   if(z.fill >= 1.0) z.valid = false;
  }

//+------------------------------------------------------------------+
//| Le FVG est-il encore exploitable ?                               |
//+------------------------------------------------------------------+
bool SMC_FvgUsable(const SMC_Zone &z, const double maxFill)
  {
   if(!z.valid) return false;
   return (z.fill < maxFill);
  }

#endif // __SMC_FVG_MQH__
//+------------------------------------------------------------------+
