//+------------------------------------------------------------------+
//|                                                   SMC_Signal.mqh |
//|      Moteur central de decision.                                 |
//|                                                                  |
//|      Toutes les conditions sont obligatoires. Aucune             |
//|      compensation par un score. Aucun signal sur bougie non      |
//|      cloturee. Aucun ordre envoye depuis ce module.              |
//+------------------------------------------------------------------+
#ifndef __SMC_SIGNAL_MQH__
#define __SMC_SIGNAL_MQH__

#include "SMC_Types.mqh"
#include "SMC_OrderBlock.mqh"

//--- resultat complet d'une evaluation
struct SMC_Eval
  {
   SMC_Conditions buy;
   SMC_Conditions sell;
   int    dir;             // +1 BUY, -1 SELL, 0 aucun
   bool   confirmed;
   string reason;          // motif du refus, pour le diagnostic
   double entry;
   double sl;
   double tp1;
   double tp2;
   double rr;
  };

//+------------------------------------------------------------------+
//| Remet une evaluation a zero                                      |
//+------------------------------------------------------------------+
void SMC_EvalReset(SMC_Eval &e)
  {
   SMC_ConditionsReset(e.buy);
   SMC_ConditionsReset(e.sell);
   e.dir = 0;
   e.confirmed = false;
   e.reason = "";
   e.entry = 0.0;
   e.sl = 0.0;
   e.tp1 = 0.0;
   e.tp2 = 0.0;
   e.rr = 0.0;
  }

//+------------------------------------------------------------------+
//| Calcule les niveaux d'entree, stop et objectifs                  |
//| entry, obBot, obTop : prix reels                                 |
//+------------------------------------------------------------------+
void SMC_ComputeLevels(SMC_Conditions &c, const int dir,
                       const double entry, const double obBot, const double obTop,
                       const double buffer, const double tp1R, const double tp2R)
  {
   c.entry = entry;
   if(dir > 0)
     {
      c.sl  = obBot - buffer;
      double risk = entry - c.sl;
      if(risk <= 0.0) { c.sl = 0.0; c.tp1 = 0.0; c.tp2 = 0.0; c.rr = 0.0; return; }
      c.tp1 = entry + risk * tp1R;
      c.tp2 = entry + risk * tp2R;
      c.rr  = (c.tp2 - entry) / risk;
     }
   else if(dir < 0)
     {
      c.sl  = obTop + buffer;
      double risk = c.sl - entry;
      if(risk <= 0.0) { c.sl = 0.0; c.tp1 = 0.0; c.tp2 = 0.0; c.rr = 0.0; return; }
      c.tp1 = entry - risk * tp1R;
      c.tp2 = entry - risk * tp2R;
      c.rr  = (entry - c.tp2) / risk;
     }
  }

//+------------------------------------------------------------------+
//| Evaluation complete d'un sens                                    |
//| Les zones et cassures sont deja calculees par les autres modules.|
//+------------------------------------------------------------------+
void SMC_EvaluateDirection(SMC_Conditions &c, const int dir,
                           const SMC_Filters &f,
                           const SMC_Break &brk,
                           const SMC_Zone &ob,
                           const SMC_Zone &fvg,
                           const bool sweepFound, const int sweepDir,
                           const double closeM5,
                           const double closeM5Prev,
                           const SMC_Rules &rules)
  {
   SMC_ConditionsReset(c);

   //--- 1. tendance H1
   c.c1_trend = (f.bias == dir);

   //--- 2. EMA 50 / 200
   if(dir > 0) c.c2_ema = (f.ema50 > f.ema200) && f.ema50Slope;
   else        c.c2_ema = (f.ema50 < f.ema200) && f.ema50Slope;

   //--- 3. cassure M15 fraiche
   c.c3_bos = (brk.dir == dir) && (brk.bar >= 0) &&
              (brk.bar <= rules.maxBreakBars) && !brk.consumed;

   //--- 4. Order Block valide, non mitige, et prix effectivement dans la zone
   bool inZone = false;
   if(ob.valid && !ob.mitigated)
      inZone = (closeM5 >= ob.bot - rules.zoneTol) &&
               (closeM5 <= ob.top + rules.zoneTol);
   c.c4_ob = ob.valid && !ob.mitigated && inZone;

   //--- 5. FVG valide, peu rempli, recouvrant l'OB si la regle l'exige
   bool overlapOk = true;
   if(rules.requireOverlap) overlapOk = SMC_ZonesOverlap(ob, fvg);
   c.c5_fvg = fvg.valid && (fvg.fill < rules.maxFvgFill) && overlapOk;

   //--- 6. Liquidity Sweep dans le meme sens
   c.c6_sweep = sweepFound && (sweepDir == dir);

   //--- 7 et 8. RSI
   c.c7_rsiM15 = f.rsiM15Ok;
   c.c8_rsiM5  = f.rsiM5Ok;

   //--- 9. bougie M5 cloturee confirmante, au-dela du milieu de zone
   bool beyond = true;
   if(rules.requireMid && ob.valid)
     {
      double mid = (ob.top + ob.bot) * 0.5;
      if(dir > 0) beyond = (closeM5 > mid);
      else        beyond = (closeM5 < mid);
     }
   if(dir > 0) c.c9_candle = (closeM5 > closeM5Prev) && beyond;
   else        c.c9_candle = (closeM5 < closeM5Prev) && beyond;

   //--- niveaux indicatifs
   if(c.c4_ob)
      SMC_ComputeLevels(c, dir, closeM5, ob.bot, ob.top, rules.buffer,
                        rules.tp1R, rules.tp2R);
  }

//+------------------------------------------------------------------+
//| Motif du premier refus, dans l'ordre des conditions              |
//+------------------------------------------------------------------+
string SMC_FirstFailure(const SMC_Conditions &c)
  {
   if(!c.c1_trend)  return "Tendance H1 non alignee";
   if(!c.c2_ema)    return "EMA 50/200 non alignees";
   if(!c.c3_bos)    return "Aucun BOS M15 frais";
   if(!c.c4_ob)     return "Aucun Order Block valide";
   if(!c.c5_fvg)    return "Aucun FVG valide";
   if(!c.c6_sweep)  return "Aucun Liquidity Sweep";
   if(!c.c7_rsiM15) return "RSI M15 hors fenetre";
   if(!c.c8_rsiM5)  return "RSI M5 hors fenetre";
   if(!c.c9_candle) return "Bougie M5 non confirmante";
   return "";
  }

#endif // __SMC_SIGNAL_MQH__
//+------------------------------------------------------------------+
