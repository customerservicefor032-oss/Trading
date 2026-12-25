//+------------------------------------------------------------------+
//|                                                SMC_Structure.mqh |
//|      BOS et CHOCH sur bougies cloturees uniquement.              |
//|                                                                  |
//|      BOS   : cassure dans le sens de la structure en cours.      |
//|      CHOCH : premiere cassure contre la structure en cours.      |
//|      La cassure se mesure sur la CLOTURE, jamais sur la meche.   |
//+------------------------------------------------------------------+
#ifndef __SMC_STRUCTURE_MQH__
#define __SMC_STRUCTURE_MQH__

#include "SMC_Types.mqh"
#include "SMC_Swing.mqh"

//+------------------------------------------------------------------+
//| Teste une cassure sur la barre i (doit etre cloturee : i >= 1)   |
//| structure : +1 haussiere, -1 baissiere, 0 indeterminee            |
//+------------------------------------------------------------------+
bool SMC_BreakAt(const double &close[], const int total, const int i,
                 const SMC_SwingSet &s, const int structure, SMC_Break &b)
  {
   SMC_BreakReset(b);
   if(i < 1 || i >= total) return false;      // barre non cloturee refusee

   // Une cassure est un FRANCHISSEMENT : la cloture depasse le niveau
   // et la cloture precedente etait encore du bon cote. Sans cette
   // condition, toute barre restee au-dessus du niveau serait vue comme
   // une nouvelle cassure et la fraicheur perdrait tout sens.
   if(i + 1 >= total) return false;

   double sh = SMC_LastHighBefore(s, i);
   if(sh > 0.0 && close[i] > sh && close[i + 1] <= sh)
     {
      b.dir   = 1;
      b.kind  = (structure < 0) ? 2 : 1;      // CHOCH si on casse une structure baissiere
      b.bar   = i;
      b.level = sh;
      return true;
     }

   double sl = SMC_LastLowBefore(s, i);
   if(sl > 0.0 && close[i] < sl && close[i + 1] >= sl)
     {
      b.dir   = -1;
      b.kind  = (structure > 0) ? 2 : 1;
      b.bar   = i;
      b.level = sl;
      return true;
     }

   return false;
  }

//+------------------------------------------------------------------+
//| Cherche la cassure la plus recente dans les maxBars dernieres    |
//| Renvoie true si une cassure existe, b contient son etat.         |
//+------------------------------------------------------------------+
bool SMC_FindLastBreak(const double &close[], const int total,
                       const SMC_SwingSet &s, const int structure,
                       const int maxBars, SMC_Break &b)
  {
   SMC_BreakReset(b);
   int limit = maxBars;
   if(limit > total - 2) limit = total - 2;
   for(int i = 1; i <= limit; i++)
     {
      SMC_Break tmp;
      if(SMC_BreakAt(close, total, i, s, structure, tmp))
        {
         b = tmp;
         return true;
        }
     }
   return false;
  }

//+------------------------------------------------------------------+
//| La cassure est-elle encore fraiche ?                             |
//+------------------------------------------------------------------+
bool SMC_BreakFresh(const SMC_Break &b, const int maxBars)
  {
   if(b.dir == 0 || b.bar < 0) return false;
   if(b.consumed) return false;
   return (b.bar <= maxBars);
  }

//+------------------------------------------------------------------+
//| Libelle lisible d'une cassure                                    |
//+------------------------------------------------------------------+
string SMC_BreakText(const SMC_Break &b)
  {
   if(b.dir == 0) return "aucune";
   string kind = (b.kind == 2) ? "CHOCH" : "BOS";
   string side = (b.dir > 0) ? "haussier" : "baissier";
   return kind + " " + side;
  }

#endif // __SMC_STRUCTURE_MQH__
//+------------------------------------------------------------------+
