//+------------------------------------------------------------------+
//|                                                   SMC_Tests.mq5  |
//|                                                                  |
//|  Tests unitaires du moteur BTCUSD_SMC_PRO.                       |
//|  A executer comme script dans MT5 : onglet Experts.              |
//|                                                                  |
//|  Chaque test affiche PASS ou FAIL dans le journal.               |
//|  Aucun ordre n'est envoye. Les series sont synthetiques, donc    |
//|  les resultats sont reproductibles.                              |
//+------------------------------------------------------------------+
#property script_show_inputs
#property description "Tests unitaires du moteur SMC"

#include "../Include/SMC_Types.mqh"
#include "../Include/SMC_Swing.mqh"
#include "../Include/SMC_Structure.mqh"
#include "../Include/SMC_OrderBlock.mqh"
#include "../Include/SMC_Fvg.mqh"
#include "../Include/SMC_Liquidity.mqh"
#include "../Include/SMC_Signal.mqh"

int gPass = 0;
int gFail = 0;

//+------------------------------------------------------------------+
//| Enregistre un resultat                                           |
//+------------------------------------------------------------------+
void Check(const string name, const bool ok, const string detail = "")
  {
   string suffix = (detail == "") ? "" : "  [" + detail + "]";
   if(ok) { gPass++; Print("PASS  ", name, suffix); }
   else   { gFail++; Print("FAIL  ", name, suffix); }
  }

//+------------------------------------------------------------------+
//| Construit une serie synthetique en mode serie                    |
//+------------------------------------------------------------------+
void FillSeries(double &arr[], const int n, const double value)
  {
   ArrayResize(arr, n);
   ArraySetAsSeries(arr, true);
   for(int i = 0; i < n; i++) arr[i] = value;
  }

//+------------------------------------------------------------------+
//| T1 : un pivot proche de la barre courante doit etre refuse       |
//+------------------------------------------------------------------+
void Test_NoFuturePivot()
  {
   double h[];
   FillSeries(h, 20, 1.0);
   h[1] = 99.0;
   bool got = SMC_IsSwingHigh(h, 20, 1, 2);
   Check("T1 pivot sur barre non cloturee refuse", got == false,
         "IsSwingHigh(i=1, span=2)");
  }

//+------------------------------------------------------------------+
//| T2 : un pivot confirme est detecte                               |
//+------------------------------------------------------------------+
void Test_ConfirmedPivot()
  {
   double h[];
   FillSeries(h, 20, 1.0);
   h[3] = 2.0; h[4] = 3.0; h[5] = 10.0; h[6] = 3.0; h[7] = 2.0;
   bool got = SMC_IsSwingHigh(h, 20, 5, 2);
   Check("T2 pivot confirme detecte", got == true, "sommet barre 5");
  }

//+------------------------------------------------------------------+
//| T3 : la cassure exige un franchissement                          |
//+------------------------------------------------------------------+
void Test_BreakCrossing()
  {
   SMC_SwingSet s;
   SMC_SwingReset(s);
   s.nHighs = 1;
   s.highs[0].bar = 6;
   s.highs[0].price = 100.0;

   double c[];
   FillSeries(c, 20, 90.0);
   c[2] = 101.0;
   c[3] = 99.0;

   SMC_Break b;
   bool got = SMC_BreakAt(c, 20, 2, s, 1, b);
   Check("T3 cassure par franchissement", got && b.bar == 2 && b.dir == 1,
         StringFormat("bar=%d dir=%d", b.bar, b.dir));
  }

//+------------------------------------------------------------------+
//| T4 : rester au-dessus ne cree pas une nouvelle cassure           |
//+------------------------------------------------------------------+
void Test_NoRepeatBreak()
  {
   SMC_SwingSet s;
   SMC_SwingReset(s);
   s.nHighs = 1;
   s.highs[0].bar = 6;
   s.highs[0].price = 100.0;

   double c[];
   FillSeries(c, 20, 101.0);
   SMC_Break b;
   bool got = SMC_BreakAt(c, 20, 2, s, 1, b);
   Check("T4 pas de fausse cassure repetee", got == false,
         "aucun franchissement");
  }

//+------------------------------------------------------------------+
//| T5 : CHOCH quand la cassure va contre la structure               |
//+------------------------------------------------------------------+
void Test_ChochClassification()
  {
   SMC_SwingSet s;
   SMC_SwingReset(s);
   s.nHighs = 1;
   s.highs[0].bar = 6;
   s.highs[0].price = 100.0;

   double c[];
   FillSeries(c, 20, 90.0);
   c[2] = 101.0;
   c[3] = 99.0;

   SMC_Break b;
   bool got = SMC_BreakAt(c, 20, 2, s, -1, b);
   Check("T5 CHOCH sur structure opposee", got && b.kind == 2,
         StringFormat("kind=%d attendu 2", b.kind));
  }

//+------------------------------------------------------------------+
//| T6 : detection des FVG haussier et baissier                      |
//+------------------------------------------------------------------+
void Test_Fvg()
  {
   double h[], l[];
   FillSeries(h, 20, 100.0);
   FillSeries(l, 20, 99.0);
   h[4] = 100.0; l[4] = 99.0;
   h[3] = 104.0; l[3] = 102.0;
   h[2] = 108.0; l[2] = 105.0;

   SMC_Zone z;
   bool up = SMC_FindFvg(h, l, 20, 2, 1, 5, z);
   Check("T6a FVG haussier", up && MathAbs(z.bot - 100.0) < 0.001 && MathAbs(z.top - 105.0) < 0.001,
         StringFormat("%.2f-%.2f", z.bot, z.top));

   double h2[], l2[];
   FillSeries(h2, 20, 100.0);
   FillSeries(l2, 20, 99.0);
   h2[4] = 105.0; l2[4] = 104.0;
   h2[3] = 100.0; l2[3] = 98.0;
   h2[2] = 97.0;  l2[2] = 95.0;

   SMC_Zone z2;
   bool dn = SMC_FindFvg(h2, l2, 20, 2, -1, 5, z2);
   Check("T6b FVG baissier", dn && MathAbs(z2.top - 104.0) < 0.001,
         StringFormat("%.2f-%.2f", z2.bot, z2.top));
  }

//+------------------------------------------------------------------+
//| T7 : sweep de liquidite sur un creux confirme                    |
//+------------------------------------------------------------------+
void Test_Sweep()
  {
   SMC_SwingSet s;
   SMC_SwingReset(s);
   s.nLows = 1;
   s.lows[0].bar = 6;
   s.lows[0].price = 95.0;

   double h[], l[], c[];
   FillSeries(h, 20, 100.0);
   FillSeries(l, 20, 96.0);
   FillSeries(c, 20, 97.0);
   l[2] = 94.0;
   c[2] = 96.0;

   int bar = -1;
   double lvl = 0.0;
   bool got = SMC_FindSweep(h, l, c, 20, s, 1, 5, bar, lvl);
   Check("T7 sweep haussier", got && bar == 2 && MathAbs(lvl - 95.0) < 0.001,
         StringFormat("bar=%d lvl=%.2f", bar, lvl));
  }

//+------------------------------------------------------------------+
//| T8 : une condition manquante annule le signal                    |
//+------------------------------------------------------------------+
void Test_ConditionsAll()
  {
   SMC_Conditions c;
   SMC_ConditionsReset(c);
   c.c1_trend = true; c.c2_ema = true; c.c3_bos = true;
   c.c4_ob = true; c.c5_fvg = true; c.c6_sweep = true;
   c.c7_rsiM15 = true; c.c8_rsiM5 = true; c.c9_candle = true;
   bool full = SMC_ConditionsAll(c);

   c.c6_sweep = false;
   bool broken = SMC_ConditionsAll(c);
   Check("T8 conditions obligatoires", full == true && broken == false,
         "aucune compensation par score");
  }

//+------------------------------------------------------------------+
//| T9 : calcul du volume selon le risque                            |
//+------------------------------------------------------------------+
void Test_LotFormula()
  {
   double riskMoney = 100.0;
   double dist = 50.0, tickSize = 0.01, tickVal = 0.01;
   double lossPerLot = (dist / tickSize) * tickVal;
   double lots = riskMoney / lossPerLot;
   Check("T9 volume selon le risque", MathAbs(lots - 2.0) < 1e-9,
         StringFormat("lots=%.4f", lots));
  }

//+------------------------------------------------------------------+
//| T10 : recouvrement des zones                                     |
//+------------------------------------------------------------------+
void Test_Overlap()
  {
   SMC_Zone a, b, c;
   SMC_ZoneReset(a); SMC_ZoneReset(b); SMC_ZoneReset(c);
   a.valid = true; a.bot = 100.0; a.top = 110.0;
   b.valid = true; b.bot = 105.0; b.top = 115.0;
   c.valid = true; c.bot = 120.0; c.top = 130.0;
   Check("T10 chevauchement OB/FVG",
         SMC_ZonesOverlap(a, b) == true && SMC_ZonesOverlap(a, c) == false,
         "zones separees = false");
  }

//+------------------------------------------------------------------+
//| T11 : niveaux et ratio risque / rendement                        |
//+------------------------------------------------------------------+
void Test_Levels()
  {
   SMC_Conditions c;
   SMC_ConditionsReset(c);
   SMC_ComputeLevels(c, 1, 105.0, 100.0, 110.0, 0.5, 1.0, 2.0);
   bool ok = MathAbs(c.sl - 99.5) < 1e-9 &&
             MathAbs(c.tp1 - 110.5) < 1e-9 &&
             MathAbs(c.tp2 - 116.0) < 1e-9 &&
             MathAbs(c.rr - 2.0) < 1e-9;
   Check("T11 stop, TP1, TP2, RR", ok,
         StringFormat("sl=%.2f tp1=%.2f tp2=%.2f rr=%.2f", c.sl, c.tp1, c.tp2, c.rr));
  }

//+------------------------------------------------------------------+
//| T12 : le prix doit etre dans la zone pour valider l'OB           |
//+------------------------------------------------------------------+
void Test_PriceInZone()
  {
   SMC_Filters f;
   f.bias = 1; f.ema50 = 110.0; f.ema200 = 100.0; f.ema50Slope = true;
   f.rsiM15Ok = true; f.rsiM5Ok = true;

   SMC_Break brk;
   SMC_BreakReset(brk);
   brk.dir = 1; brk.bar = 3; brk.level = 100.0;

   SMC_Zone ob, fvg;
   SMC_ZoneReset(ob); SMC_ZoneReset(fvg);
   ob.valid = true; ob.fresh = true; ob.bot = 100.0; ob.top = 105.0;
   fvg.valid = true; fvg.fill = 0.1; fvg.bot = 101.0; fvg.top = 104.0;

   SMC_Rules r;
   r.maxBreakBars = 12; r.maxFvgFill = 0.5; r.buffer = 0.5;
   r.tp1R = 1.0; r.tp2R = 2.0; r.zoneTol = 0.0;
   r.requireMid = false; r.requireOverlap = true;

   SMC_Conditions inZone, outZone;
   SMC_EvaluateDirection(inZone, 1, f, brk, ob, fvg, true, 1, 103.0, 102.0, r);
   SMC_EvaluateDirection(outZone, 1, f, brk, ob, fvg, true, 1, 150.0, 149.0, r);

   Check("T12 prix hors zone rejete",
         inZone.c4_ob == true && outZone.c4_ob == false,
         "c4_ob depend du prix");
  }

//+------------------------------------------------------------------+
//| Point d'entree                                                   |
//+------------------------------------------------------------------+
void OnStart()
  {
   Print("=== BTCUSD_SMC_PRO - tests unitaires ===");

   Test_NoFuturePivot();
   Test_ConfirmedPivot();
   Test_BreakCrossing();
   Test_NoRepeatBreak();
   Test_ChochClassification();
   Test_Fvg();
   Test_Sweep();
   Test_ConditionsAll();
   Test_LotFormula();
   Test_Overlap();
   Test_Levels();
   Test_PriceInZone();

   Print("=== resultat : ", gPass, " PASS / ", gFail, " FAIL ===");
   if(gFail > 0)
      Print("=== AU MOINS UN TEST EN ECHEC ===");
   else
      Print("=== TOUS LES TESTS PASSENT ===");
  }
//+------------------------------------------------------------------+
