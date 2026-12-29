//+------------------------------------------------------------------+
//|                                              BTCUSD_SMC_PRO.mq5  |
//|                                                                  |
//|  Indicateur Smart Money Concepts pour BTCUSD.                    |
//|  H1 = filtre de tendance, M15 = structure et zones,              |
//|  M5 = confirmation et declenchement.                             |
//|                                                                  |
//|  Cet indicateur n'envoie AUCUN ordre.                            |
//|  Toutes les validations se font sur bougies cloturees.           |
//+------------------------------------------------------------------+
#property copyright   "BTCUSD_SMC_PRO"
#property version     "1.00"
#property description "SMC H1/M15/M5 - analyse et diagnostic, aucun ordre"
#property indicator_chart_window
#property indicator_buffers 8
#property indicator_plots   2

#property indicator_label1  "BUY"
#property indicator_type1   DRAW_ARROW
#property indicator_color1  clrLime
#property indicator_width1  3

#property indicator_label2  "SELL"
#property indicator_type2   DRAW_ARROW
#property indicator_color2  clrRed
#property indicator_width2  3

#include "Include/SMC_Types.mqh"
#include "Include/SMC_Swing.mqh"
#include "Include/SMC_Structure.mqh"
#include "Include/SMC_OrderBlock.mqh"
#include "Include/SMC_Fvg.mqh"
#include "Include/SMC_Liquidity.mqh"
#include "Include/SMC_Filters.mqh"
#include "Include/SMC_Signal.mqh"
#include "Include/SMC_Panel.mqh"
#include "Include/SMC_Alerts.mqh"

//--- parametres
input group             "Structure"
input int               InpSwingSpan      = 2;      // Amplitude des pivots (barres)
input int               InpLookback       = 300;    // Barres analysees
input int               InpBosMaxBars     = 12;     // Fraicheur maximale du BOS
input int               InpObLookback     = 10;     // Recherche de l'Order Block
input int               InpFvgLookback    = 20;     // Recherche du FVG
input double            InpFvgMaxFill     = 0.50;   // Remplissage maximal du FVG
input int               InpSweepMaxBars   = 20;     // Fraicheur du Liquidity Sweep
input double            InpZoneTolPct     = 20.0;   // Tolerance d'entree (% de la hauteur OB)
input bool              InpRequireMid     = true;   // Cloture au-dela du milieu de zone
input bool              InpRequireOverlap = true;   // Le FVG doit recouvrir l'Order Block

input group             "Indicateurs"
input int               InpEmaFast        = 50;     // EMA rapide (H1)
input int               InpEmaSlow        = 200;    // EMA lente (H1)
input int               InpRsiPeriod      = 14;     // Periode RSI
input int               InpSlopeBars      = 5;      // Barres pour la pente

input group             "Fenetres RSI"
input double            InpRsiBuyMin      = 50.0;   // BUY : RSI minimum
input double            InpRsiBuyMax      = 70.0;   // BUY : RSI maximum
input double            InpRsiSellMin     = 30.0;   // SELL : RSI minimum
input double            InpRsiSellMax     = 50.0;   // SELL : RSI maximum

input group             "Niveaux"
input double            InpSlBufferPoints = 50.0;   // Marge sous l'Order Block (points)
input double            InpTp1R           = 1.0;    // TP1 en R
input double            InpTp2R           = 2.0;    // TP2 en R

input group             "Affichage"
input bool              InpShowPanel      = true;   // Panneau visible
input int               InpMaxSpreadPts   = 0;      // Plafond spread affiche (0 = ignore)
input ENUM_SMC_CORNER   InpPanelCorner    = SMC_TOP_LEFT;  // Position du panneau

input group             "Alertes"
input bool              InpAlertPopup     = true;   // Fenetre d'alerte
input bool              InpAlertPush      = false;  // Notification MT5
input bool              InpAlertSound     = true;   // Alerte sonore
input string            InpAlertSoundFile = "alert.wav";

//--- buffers
double gBuyBuf[];
double gSellBuf[];
double gObTopBuf[];
double gObBotBuf[];
double gFvgTopBuf[];
double gFvgBotBuf[];
double gBiasBuf[];
double gReadyBuf[];

//--- handles
int hEma50  = INVALID_HANDLE;
int hEma200 = INVALID_HANDLE;
int hRsiM15 = INVALID_HANDLE;
int hRsiM5  = INVALID_HANDLE;

//--- etat
SMC_SwingSet   gSw15;
SMC_Break      gBreak;
SMC_Zone       gOb;
SMC_Zone       gFvg;
SMC_Filters    gFilters;
SMC_Conditions gCond;
SMC_Eval       gEval;
SMC_Rules      gRules;
bool           gSweepOk = false;
int            gSweepDir = 0;
int            gSweepBar = -1;
double         gSweepLevel = 0.0;
bool           gCandleOk = false;
string         gReason = "";
datetime       gLastBar = 0;
datetime       gAlertBar = 0;
int            gAlertBreak = -1;

//+------------------------------------------------------------------+
//| Initialisation                                                   |
//+------------------------------------------------------------------+
int OnInit()
  {
   SetIndexBuffer(0, gBuyBuf,    INDICATOR_DATA);
   SetIndexBuffer(1, gSellBuf,   INDICATOR_DATA);
   SetIndexBuffer(2, gObTopBuf,  INDICATOR_CALCULATIONS);
   SetIndexBuffer(3, gObBotBuf,  INDICATOR_CALCULATIONS);
   SetIndexBuffer(4, gFvgTopBuf, INDICATOR_CALCULATIONS);
   SetIndexBuffer(5, gFvgBotBuf, INDICATOR_CALCULATIONS);
   SetIndexBuffer(6, gBiasBuf,   INDICATOR_CALCULATIONS);
   SetIndexBuffer(7, gReadyBuf,  INDICATOR_CALCULATIONS);

   PlotIndexSetInteger(0, PLOT_ARROW, 233);
   PlotIndexSetInteger(1, PLOT_ARROW, 234);
   PlotIndexSetDouble(0, PLOT_EMPTY_VALUE, 0.0);
   PlotIndexSetDouble(1, PLOT_EMPTY_VALUE, 0.0);

   hEma50  = iMA(_Symbol, PERIOD_H1,  InpEmaFast, 0, MODE_EMA, PRICE_CLOSE);
   hEma200 = iMA(_Symbol, PERIOD_H1,  InpEmaSlow, 0, MODE_EMA, PRICE_CLOSE);
   hRsiM15 = iRSI(_Symbol, PERIOD_M15, InpRsiPeriod, PRICE_CLOSE);
   hRsiM5  = iRSI(_Symbol, PERIOD_M5,  InpRsiPeriod, PRICE_CLOSE);

   if(hEma50 == INVALID_HANDLE || hEma200 == INVALID_HANDLE ||
      hRsiM15 == INVALID_HANDLE || hRsiM5 == INVALID_HANDLE)
     {
      Print("BTCUSD_SMC_PRO : creation des handles impossible - code ", GetLastError());
      return INIT_FAILED;
     }

   SMC_EvalReset(gEval);
   SMC_ZoneReset(gOb);
   SMC_ZoneReset(gFvg);
   SMC_BreakReset(gBreak);
   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
//| Liberation des ressources                                        |
//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   if(hEma50  != INVALID_HANDLE) IndicatorRelease(hEma50);
   if(hEma200 != INVALID_HANDLE) IndicatorRelease(hEma200);
   if(hRsiM15 != INVALID_HANDLE) IndicatorRelease(hRsiM15);
   if(hRsiM5  != INVALID_HANDLE) IndicatorRelease(hRsiM5);
   SMC_PanelClear();
   ChartRedraw();
  }

//+------------------------------------------------------------------+
//| Remplit les tableaux depuis un jeu de bougies                    |
//+------------------------------------------------------------------+
void SMC_Extract(const MqlRates &r[], const int n,
                 double &o[], double &h[], double &l[], double &c[], datetime &t[])
  {
   ArrayResize(o, n); ArrayResize(h, n); ArrayResize(l, n);
   ArrayResize(c, n); ArrayResize(t, n);
   for(int i = 0; i < n; i++)
     {
      o[i] = r[i].open;
      h[i] = r[i].high;
      l[i] = r[i].low;
      c[i] = r[i].close;
      t[i] = r[i].time;
     }
   ArraySetAsSeries(o, true); ArraySetAsSeries(h, true);
   ArraySetAsSeries(l, true); ArraySetAsSeries(c, true);
   ArraySetAsSeries(t, true);
  }

//+------------------------------------------------------------------+
//| Recalcule toute l'analyse                                        |
//+------------------------------------------------------------------+
void SMC_Recalculate()
  {
   gReason = "";
   if(!SMC_MtfSyncOk(_Symbol))
     {
      gReason = "Barres superieures non cloturees (sync MTF)";
      return;
     }
   gSweepOk = false;
   gSweepDir = 0;
   gCandleOk = false;
   SMC_EvalReset(gEval);
   // Les conditions repartent de zero : sur sortie anticipee, le panneau ne
   // doit pas afficher l'evaluation precedente.
   SMC_ConditionsReset(gCond);
   SMC_ZoneReset(gOb);
   SMC_ZoneReset(gFvg);
   SMC_BreakReset(gBreak);

   //--- M15 : structure et zones
   MqlRates r15[];
   ArraySetAsSeries(r15, true);
   int n15 = CopyRates(_Symbol, PERIOD_M15, 0, InpLookback, r15);
   if(n15 < 80)
     {
      gReason = "Historique M15 insuffisant";
      return;
     }

   double o15[], h15[], l15[], c15[];
   datetime t15[];
   SMC_Extract(r15, n15, o15, h15, l15, c15, t15);

   SMC_SwingScan(gSw15, h15, l15, t15, n15, InpSwingSpan, InpLookback);

   //--- M5 : confirmation
   MqlRates r5[];
   ArraySetAsSeries(r5, true);
   int n5 = CopyRates(_Symbol, PERIOD_M5, 0, InpLookback, r5);
   if(n5 < 60)
     {
      gReason = "Historique M5 insuffisant";
      return;
     }

   double o5[], h5[], l5[], c5[];
   datetime t5[];
   SMC_Extract(r5, n5, o5, h5, l5, c5, t5);

   //--- filtres H1 / M15 / M5
   SMC_ComputeFilters(gFilters, hEma50, hEma200, hRsiM15, hRsiM5,
                      c5, n5, InpSlopeBars,
                      InpRsiBuyMin, InpRsiBuyMax,
                      InpRsiSellMin, InpRsiSellMax);

   if(!gFilters.dataOk)
     {
      gReason = "DONNEES H1 NON CHARGEES";
      return;
     }

   if(gFilters.bias == 0)
     {
      gReason = "Biais H1 neutre";
      return;
     }

   //--- cassure M15
   SMC_FindLastBreak(c15, n15, gSw15, gSw15.structure, InpBosMaxBars, gBreak);

   //--- Order Block et FVG rattaches a la cassure
   if(gBreak.dir == gFilters.bias && gBreak.bar >= 0)
     {
      if(SMC_FindOrderBlock(o15, h15, l15, c15, n15, gBreak.bar,
                            gBreak.dir, InpObLookback, gOb))
         SMC_UpdateZone(gOb, h15, l15, c15, n15, gBreak.dir, gBreak.bar);

      if(SMC_FindFvg(h15, l15, n15, gBreak.bar, gBreak.dir, InpFvgLookback, gFvg))
         SMC_UpdateFvgFill(gFvg, h15, l15, n15, gBreak.dir);
     }

   //--- sweep de liquidite
   int sBar = -1;
   double sLvl = 0.0;
   gSweepOk = SMC_FindSweep(h15, l15, c15, n15, gSw15, gFilters.bias,
                            InpSweepMaxBars, sBar, sLvl);
   gSweepBar = sBar;
   gSweepLevel = sLvl;
   if(gSweepOk)
     {
      if(SMC_SweepAmbiguous(h15, l15, c15, n15, gSw15, InpSweepMaxBars, sBar))
         gSweepOk = false;
      else
         gSweepDir = gFilters.bias;
     }

   //--- confirmation de la bougie M5 cloturee
   if(n5 >= 3)
     {
      if(gFilters.bias > 0) gCandleOk = (c5[1] > c5[2]);
      else                  gCandleOk = (c5[1] < c5[2]);
     }

   //--- regles d'application
   gRules.maxBreakBars  = InpBosMaxBars;
   gRules.maxFvgFill    = InpFvgMaxFill;
   gRules.buffer        = InpSlBufferPoints * _Point;
   gRules.tp1R          = InpTp1R;
   gRules.tp2R          = InpTp2R;
   gRules.requireMid    = InpRequireMid;
   gRules.requireOverlap = InpRequireOverlap;
   gRules.zoneTol       = 0.0;
   if(gOb.valid && gOb.top > gOb.bot)
      gRules.zoneTol = (gOb.top - gOb.bot) * InpZoneTolPct / 100.0;

   //--- evaluation des deux sens
   SMC_EvaluateDirection(gEval.buy, 1, gFilters, gBreak, gOb, gFvg,
                         gSweepOk, gSweepDir, c5[1], c5[2], gRules);

   SMC_EvaluateDirection(gEval.sell, -1, gFilters, gBreak, gOb, gFvg,
                         gSweepOk, gSweepDir, c5[1], c5[2], gRules);

   //--- le sens du biais decide, l'autre est ignore
   if(gFilters.bias > 0)
     {
      gCond = gEval.buy;
      if(SMC_ConditionsAll(gCond)) { gEval.dir = 1; gEval.confirmed = true; }
      else gReason = SMC_FirstFailure(gCond);
     }
   else
     {
      gCond = gEval.sell;
      if(SMC_ConditionsAll(gCond)) { gEval.dir = -1; gEval.confirmed = true; }
      else gReason = SMC_FirstFailure(gCond);
     }

   gEval.entry = gCond.entry;
   gEval.sl = gCond.sl;
   gEval.tp1 = gCond.tp1;
   gEval.tp2 = gCond.tp2;
   gEval.rr = gCond.rr;
  }

//+------------------------------------------------------------------+
//| Calcul principal                                                 |
//+------------------------------------------------------------------+
int OnCalculate(const int rates_total, const int prev_calculated,
                const datetime &time[], const double &open[], const double &high[],
                const double &low[], const double &close[], const long &tick_volume[],
                const long &volume[], const int &spread[])
  {
   if(rates_total < 120) return 0;

   ArraySetAsSeries(time, true);
   ArraySetAsSeries(high, true);
   ArraySetAsSeries(low, true);

   //--- une seule evaluation par bougie M5 cloturee
   if(time[0] != gLastBar)
     {
      gLastBar = time[0];
      SMC_Recalculate();
     }

   //--- buffers : seules les deux dernieres barres sont ecrites
   int limit = (prev_calculated <= 0) ? rates_total - 1 : 1;
   for(int i = limit; i >= 0; i--)
     {
      gBuyBuf[i]    = 0.0;
      gSellBuf[i]   = 0.0;
      gObTopBuf[i]  = 0.0;
      gObBotBuf[i]  = 0.0;
      gFvgTopBuf[i] = 0.0;
      gFvgBotBuf[i] = 0.0;
      gBiasBuf[i]   = (double)gFilters.bias;
      gReadyBuf[i]  = gEval.confirmed ? 1.0 : 0.0;
     }

   gObTopBuf[1]  = gOb.valid ? gOb.top : 0.0;
   gObBotBuf[1]  = gOb.valid ? gOb.bot : 0.0;
   gFvgTopBuf[1] = gFvg.valid ? gFvg.top : 0.0;
   gFvgBotBuf[1] = gFvg.valid ? gFvg.bot : 0.0;

   //--- fleche sur la bougie cloturee, une seule fois par signal
   if(gEval.confirmed && gEval.dir != 0 && time[0] != gAlertBar && gBreak.bar != gAlertBreak)
     {
      gAlertBar = time[0];
      gAlertBreak = gBreak.bar;
      double offset = 30.0 * _Point;
      if(gEval.dir > 0)
         gBuyBuf[1] = low[1] - offset;
      else
         gSellBuf[1] = high[1] + offset;

      string text = SMC_AlertText(_Symbol, "M5", gEval.dir,
                                  SMC_BiasText(gFilters.bias),
                                  gEval.entry, gEval.sl, gEval.tp1, gEval.tp2);
      SMC_FireAlert(text, InpAlertPopup, InpAlertPush, InpAlertSound, InpAlertSoundFile);
      Print("BTCUSD_SMC_PRO : ", gEval.dir > 0 ? "BUY" : "SELL", " confirme",
            " entry ", DoubleToString(gEval.entry, _Digits),
            " sl ", DoubleToString(gEval.sl, _Digits),
            " tp1 ", DoubleToString(gEval.tp1, _Digits),
            " tp2 ", DoubleToString(gEval.tp2, _Digits));
     }

   //--- panneau
   SMC_PanelDraw(InpShowPanel, InpPanelCorner, InpMaxSpreadPts, _Symbol, "M5", gFilters, gBreak, gOb, gFvg,
                 gSweepOk, gCandleOk, gCond, gReason);

   return rates_total;
  }
//+------------------------------------------------------------------+
