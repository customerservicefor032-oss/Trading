//+------------------------------------------------------------------+
//|                                          BTCUSD_SMC_PRO_EA.mq5   |
//|                                                                  |
//|  Expert Advisor BTCUSD uniquement.                               |
//|  Reprend le moteur SMC H1/M15/M5 et execute les signaux.         |
//|                                                                  |
//|  Aucune martingale, aucun grid, aucun lot recovery.              |
//|  Un seul symbole : BTCUSD (verifie a l'initialisation).          |
//+------------------------------------------------------------------+
#property copyright   "BTCUSD_SMC_PRO"
#property version     "1.00"
#property description "SMC H1/M15/M5 - execution automatique BTCUSD"
#property strict

#include "Include/SMC_Types.mqh"
#include "Include/SMC_Swing.mqh"
#include "Include/SMC_Structure.mqh"
#include "Include/SMC_OrderBlock.mqh"
#include "Include/SMC_Fvg.mqh"
#include "Include/SMC_Liquidity.mqh"
#include "Include/SMC_Filters.mqh"
#include "Include/SMC_Signal.mqh"

//--- parametres de structure
input group             "Structure SMC"
input int               InpSwingSpan      = 2;
input int               InpLookback       = 300;
input int               InpBosMaxBars     = 12;
input int               InpObLookback     = 10;
input int               InpFvgLookback    = 20;
input double            InpFvgMaxFill     = 0.50;
input int               InpSweepMaxBars   = 20;
input double            InpZoneTolPct     = 20.0;   // Tolerance d'entree (% hauteur OB)
input bool              InpRequireMid     = true;   // Cloture au-dela du milieu de zone
input bool              InpRequireOverlap = true;   // Le FVG doit recouvrir l'OB

input group             "Indicateurs"
input int               InpEmaFast        = 50;
input int               InpEmaSlow        = 200;
input int               InpRsiPeriod      = 14;
input int               InpSlopeBars      = 5;
input double            InpRsiBuyMin      = 50.0;
input double            InpRsiBuyMax      = 70.0;
input double            InpRsiSellMin     = 30.0;
input double            InpRsiSellMax     = 50.0;

input group             "Niveaux"
input double            InpSlBufferPoints = 50.0;
input double            InpTp1R           = 1.0;
input double            InpTp2R           = 2.0;

input group             "Risque"
input double            InpRiskPercent    = 0.5;    // Risque par transaction (% du solde)
input int               InpMaxPositions   = 1;      // Positions simultanees maximum
input int               InpMaxTradesDay   = 2;      // Trades par jour (0 = illimite)
input double            InpMaxDailyLoss   = 2.0;    // Perte journaliere max (% du solde)
input double            InpMaxSpreadPct   = 0.05;   // Spread max en % du prix

input group             "Execution"
input int               InpMagic          = 20270101;
input int               InpSlippagePoints = 100;
input bool              InpAutoStart      = true;   // AUTO TRADING actif au demarrage
input bool              InpCloseOnDailyLoss = true; // Fermer si perte du jour atteinte
input double            InpPartialPct     = 50.0;   // % ferme a TP1 (0 = desactive)
input double            InpTrailStartR    = 1.0;    // Trailing actif a partir de xR (0 = off)
input double            InpTrailDistR     = 0.5;    // Distance du trailing en R

input group             "Affichage"
input bool              InpShowPanel      = true;
input ENUM_SMC_CORNER   InpPanelCorner    = SMC_BOTTOM_LEFT;  // Position du panneau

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
SMC_Rules      gRules;
bool           gSweepOk = false;
int            gSweepDir = 0;
bool           gCandleOk = false;
string         gReason = "";
string         gBlock = "";
bool           gAutoOn = true;
datetime       gLastBar = 0;
datetime       gLastTradeBar = 0;
datetime       gLastBosTime = 0;
datetime       gLastPanel = 0;
double         gEntry = 0.0, gSl = 0.0, gTp1 = 0.0, gTp2 = 0.0, gRr = 0.0;

//+------------------------------------------------------------------+
//| Le symbole est-il bien BTCUSD ?                                  |
//+------------------------------------------------------------------+
bool IsBtcSymbol()
  {
   string s = _Symbol;
   StringToUpper(s);
   return (StringFind(s, "BTC") >= 0);
  }

//+------------------------------------------------------------------+
//| Mode de remplissage accepte par le broker                        |
//+------------------------------------------------------------------+
ENUM_ORDER_TYPE_FILLING FillingMode()
  {
   uint f = (uint)SymbolInfoInteger(_Symbol, SYMBOL_FILLING_MODE);
   if((f & SYMBOL_FILLING_FOK) != 0) return ORDER_FILLING_FOK;
   if((f & SYMBOL_FILLING_IOC) != 0) return ORDER_FILLING_IOC;
   return ORDER_FILLING_RETURN;
  }

//+------------------------------------------------------------------+
//| Initialisation                                                   |
//+------------------------------------------------------------------+
int OnInit()
  {
   if(!IsBtcSymbol())
     {
      Print("BTCUSD_SMC_PRO_EA : symbole ", _Symbol, " refuse. Cet EA ne traite que BTCUSD.");
      return INIT_FAILED;
     }

   hEma50  = iMA(_Symbol, PERIOD_H1,  InpEmaFast, 0, MODE_EMA, PRICE_CLOSE);
   hEma200 = iMA(_Symbol, PERIOD_H1,  InpEmaSlow, 0, MODE_EMA, PRICE_CLOSE);
   hRsiM15 = iRSI(_Symbol, PERIOD_M15, InpRsiPeriod, PRICE_CLOSE);
   hRsiM5  = iRSI(_Symbol, PERIOD_M5,  InpRsiPeriod, PRICE_CLOSE);

   if(hEma50 == INVALID_HANDLE || hEma200 == INVALID_HANDLE ||
      hRsiM15 == INVALID_HANDLE || hRsiM5 == INVALID_HANDLE)
     {
      Print("BTCUSD_SMC_PRO_EA : handles impossibles - code ", GetLastError());
      return INIT_FAILED;
     }

   LoadAutoState();
   LoadState();
   SMC_ZoneReset(gOb);
   SMC_ZoneReset(gFvg);
   SMC_BreakReset(gBreak);
   SMC_ConditionsReset(gCond);
   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
//| Liberation                                                       |
//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   if(hEma50  != INVALID_HANDLE) IndicatorRelease(hEma50);
   if(hEma200 != INVALID_HANDLE) IndicatorRelease(hEma200);
   if(hRsiM15 != INVALID_HANDLE) IndicatorRelease(hRsiM15);
   if(hRsiM5  != INVALID_HANDLE) IndicatorRelease(hRsiM5);
   ObjectsDeleteAll(0, "SMC_EA_");
   ChartRedraw();
  }

//+------------------------------------------------------------------+
//| Debut de journee serveur                                         |
//+------------------------------------------------------------------+
datetime DayStart()
  {
   MqlDateTime t;
   TimeToStruct(TimeCurrent(), t);
   t.hour = 0; t.min = 0; t.sec = 0;
   return StructToTime(t);
  }

//+------------------------------------------------------------------+
//| Resultat net du jour pour ce magic                               |
//+------------------------------------------------------------------+
double DailyResult()
  {
   HistorySelect(DayStart(), TimeCurrent());
   double sum = 0.0;
   for(int i = HistoryDealsTotal() - 1; i >= 0; i--)
     {
      ulong tk = HistoryDealGetTicket(i);
      if(tk == 0) continue;
      if(HistoryDealGetString(tk, DEAL_SYMBOL) != _Symbol) continue;
      if((int)HistoryDealGetInteger(tk, DEAL_MAGIC) != InpMagic) continue;
      sum += HistoryDealGetDouble(tk, DEAL_PROFIT)
           + HistoryDealGetDouble(tk, DEAL_SWAP)
           + HistoryDealGetDouble(tk, DEAL_COMMISSION);
     }
   return sum;
  }

//+------------------------------------------------------------------+
//| Nombre de trades ouverts aujourd'hui                             |
//+------------------------------------------------------------------+
int TradesToday()
  {
   HistorySelect(DayStart(), TimeCurrent());
   int n = 0;
   for(int i = HistoryDealsTotal() - 1; i >= 0; i--)
     {
      ulong tk = HistoryDealGetTicket(i);
      if(tk == 0) continue;
      if(HistoryDealGetString(tk, DEAL_SYMBOL) != _Symbol) continue;
      if((int)HistoryDealGetInteger(tk, DEAL_MAGIC) != InpMagic) continue;
      if((ENUM_DEAL_ENTRY)HistoryDealGetInteger(tk, DEAL_ENTRY) != DEAL_ENTRY_IN) continue;
      n++;
     }
   return n;
  }

//+------------------------------------------------------------------+
//| Positions ouvertes de cet EA                                     |
//+------------------------------------------------------------------+
int OpenPositions()
  {
   int n = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong tk = PositionGetTicket(i);
      if(tk == 0) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((int)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;
      n++;
     }
   return n;
  }

//+------------------------------------------------------------------+
//| Ferme toutes les positions de cet EA                             |
//+------------------------------------------------------------------+
void CloseAll(const string why)
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong tk = PositionGetTicket(i);
      if(tk == 0) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((int)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;

      double vol = PositionGetDouble(POSITION_VOLUME);
      bool isBuy = ((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      if(vol <= 0) continue;

      MqlTradeRequest r; MqlTradeResult rr;
      ZeroMemory(r); ZeroMemory(rr);
      r.action       = TRADE_ACTION_DEAL;
      r.position     = tk;
      r.symbol       = _Symbol;
      r.volume       = vol;
      r.type         = isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
      r.price        = isBuy ? SymbolInfoDouble(_Symbol, SYMBOL_BID)
                             : SymbolInfoDouble(_Symbol, SYMBOL_ASK);
      r.deviation    = InpSlippagePoints;
      r.magic        = InpMagic;
      r.comment      = "SMC stop jour";
      r.type_filling = FillingMode();

      if(OrderSend(r, rr))
         PrintFormat("SMC_EA : #%I64u fermee (%s)", tk, why);
      else
         PrintFormat("SMC_EA : fermeture #%I64u refusee - retcode %d", tk, rr.retcode);
     }
  }

//+------------------------------------------------------------------+
//| Taille de position selon le risque et le stop                    |
//+------------------------------------------------------------------+
bool ComputeLots(const double entry, const double sl, double &lots, string &why)
  {
   lots = 0.0;
   double dist = MathAbs(entry - sl);
   if(dist <= 0.0) { why = "Stop nul"; return false; }

   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double riskMoney = balance * InpRiskPercent / 100.0;
   if(riskMoney <= 0.0) { why = "Risque nul"; return false; }

   double tickSize = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   double tickVal  = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE);
   if(tickSize <= 0.0 || tickVal <= 0.0) { why = "Specifications indisponibles"; return false; }

   double lossPerLot = (dist / tickSize) * tickVal;
   if(lossPerLot <= 0.0) { why = "Perte par lot nulle"; return false; }

   double raw = riskMoney / lossPerLot;

   double minLot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double maxLot = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double step   = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   if(step <= 0.0) step = 0.01;

   raw = MathFloor(raw / step) * step;
   if(raw < minLot)
     {
      why = StringFormat("Volume mini %.2f > risque autorise (%.2f)", minLot, raw);
      return false;
     }
   if(raw > maxLot) raw = maxLot;

   lots = raw;
   return true;
  }

//+------------------------------------------------------------------+
//| Envoi de l'ordre                                                 |
//+------------------------------------------------------------------+
bool OpenTrade(const int dir, const double entry, const double sl, const double tp)
  {
   double lots = 0.0;
   string why = "";
   if(!ComputeLots(entry, sl, lots, why))
     {
      gBlock = why;
      Print("SMC_EA : ordre refuse - ", why);
      return false;
     }

   double price = (dir > 0) ? SymbolInfoDouble(_Symbol, SYMBOL_ASK)
                            : SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double stopLevel = (double)SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) * _Point;
   if(MathAbs(price - sl) < stopLevel || MathAbs(tp - price) < stopLevel)
     {
      gBlock = "Stops trop proches du broker";
      Print("SMC_EA : stops trop proches (stop level ", stopLevel, ")");
      return false;
     }

   MqlTradeRequest r; MqlTradeResult rr;
   ZeroMemory(r); ZeroMemory(rr);
   r.action       = TRADE_ACTION_DEAL;
   r.symbol       = _Symbol;
   r.volume       = lots;
   r.type         = (dir > 0) ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   r.price        = price;
   r.sl           = sl;
   r.tp           = tp;
   r.deviation    = InpSlippagePoints;
   r.magic        = InpMagic;
   r.comment      = "SMC_PRO";
   r.type_filling = FillingMode();

   if(!OrderSend(r, rr))
     {
      gBlock = StringFormat("OrderSend refus retcode %d", rr.retcode);
      PrintFormat("SMC_EA : echec %s %.2f lots - retcode %d (%s)",
                  (dir > 0 ? "BUY" : "SELL"), lots, rr.retcode, rr.comment);
      return false;
     }

   // memorise TP1 et le risque initial par position ouverte
   double riskDist = MathAbs(price - sl);
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ptk = PositionGetTicket(i);
      if(ptk == 0) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((int)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;
      string kTp1 = "SMC_TP1_" + IntegerToString((int)ptk);
      if(GlobalVariableCheck(kTp1)) continue;
      GlobalVariableSet(kTp1, gTp1);
      GlobalVariableSet("SMC_RSK_" + IntegerToString((int)ptk), riskDist);
     }

   PrintFormat("SMC_EA : %s %.2f lots a %.2f  SL %.2f  TP %.2f",
               (dir > 0 ? "BUY" : "SELL"), lots, price, sl, tp);
   return true;
  }

//+------------------------------------------------------------------+
//| Remplissage des tableaux depuis les bougies                      |
//+------------------------------------------------------------------+
void Extract(const MqlRates &r[], const int n,
             double &o[], double &h[], double &l[], double &c[], datetime &t[])
  {
   ArrayResize(o, n); ArrayResize(h, n); ArrayResize(l, n);
   ArrayResize(c, n); ArrayResize(t, n);
   for(int i = 0; i < n; i++)
     {
      o[i] = r[i].open; h[i] = r[i].high; l[i] = r[i].low;
      c[i] = r[i].close; t[i] = r[i].time;
     }
   ArraySetAsSeries(o, true); ArraySetAsSeries(h, true);
   ArraySetAsSeries(l, true); ArraySetAsSeries(c, true);
   ArraySetAsSeries(t, true);
  }

//+------------------------------------------------------------------+
//| Analyse complete, sur bougies cloturees                          |
//+------------------------------------------------------------------+
bool BuildAnalysis()
  {
   gReason = "";
   gBlock = "";
   SMC_ZoneReset(gOb);
   SMC_ZoneReset(gFvg);
   SMC_BreakReset(gBreak);
   SMC_ConditionsReset(gCond);
   gSweepOk = false;
   gSweepDir = 0;
   gCandleOk = false;

   if(!SMC_MtfSyncOk(_Symbol))
     { gReason = "Barres superieures non cloturees (sync MTF)"; return false; }

   MqlRates r15[]; ArraySetAsSeries(r15, true);
   int n15 = CopyRates(_Symbol, PERIOD_M15, 0, InpLookback, r15);
   if(n15 < 80) { gReason = "Historique M15 insuffisant"; return false; }

   double o15[], h15[], l15[], c15[]; datetime t15[];
   Extract(r15, n15, o15, h15, l15, c15, t15);

   MqlRates r5[]; ArraySetAsSeries(r5, true);
   int n5 = CopyRates(_Symbol, PERIOD_M5, 0, InpLookback, r5);
   if(n5 < 60) { gReason = "Historique M5 insuffisant"; return false; }

   double o5[], h5[], l5[], c5[]; datetime t5[];
   Extract(r5, n5, o5, h5, l5, c5, t5);

   SMC_SwingScan(gSw15, h15, l15, t15, n15, InpSwingSpan, InpLookback);

   SMC_ComputeFilters(gFilters, hEma50, hEma200, hRsiM15, hRsiM5,
                      c5, n5, InpSlopeBars,
                      InpRsiBuyMin, InpRsiBuyMax,
                      InpRsiSellMin, InpRsiSellMax);

   if(gFilters.bias == 0) { gReason = "Biais H1 neutre"; return false; }

   SMC_FindLastBreak(c15, n15, gSw15, gSw15.structure, InpBosMaxBars, gBreak);

   if(gBreak.dir == gFilters.bias && gBreak.bar >= 0)
     {
      if(SMC_FindOrderBlock(o15, h15, l15, c15, n15, gBreak.bar,
                            gBreak.dir, InpObLookback, gOb))
         SMC_UpdateZone(gOb, h15, l15, c15, n15, gBreak.dir, gBreak.bar);

      if(SMC_FindFvg(h15, l15, n15, gBreak.bar, gBreak.dir, InpFvgLookback, gFvg))
         SMC_UpdateFvgFill(gFvg, h15, l15, n15, gBreak.dir);
     }

   int sBar = -1; double sLvl = 0.0;
   gSweepOk = SMC_FindSweep(h15, l15, c15, n15, gSw15, gFilters.bias,
                            InpSweepMaxBars, sBar, sLvl);
   if(gSweepOk)
     {
      if(SMC_SweepAmbiguous(h15, l15, c15, n15, gSw15, InpSweepMaxBars, sBar))
         gSweepOk = false;
      else
         gSweepDir = gFilters.bias;
     }

   if(n5 >= 3)
     {
      if(gFilters.bias > 0) gCandleOk = (c5[1] > c5[2]);
      else                  gCandleOk = (c5[1] < c5[2]);
     }

   gRules.maxBreakBars   = InpBosMaxBars;
   gRules.maxFvgFill     = InpFvgMaxFill;
   gRules.buffer         = InpSlBufferPoints * _Point;
   gRules.tp1R           = InpTp1R;
   gRules.tp2R           = InpTp2R;
   gRules.requireMid     = InpRequireMid;
   gRules.requireOverlap = InpRequireOverlap;
   gRules.zoneTol        = 0.0;
   if(gOb.valid && gOb.top > gOb.bot)
      gRules.zoneTol = (gOb.top - gOb.bot) * InpZoneTolPct / 100.0;

   SMC_EvaluateDirection(gCond, gFilters.bias, gFilters, gBreak, gOb, gFvg,
                         gSweepOk, gSweepDir, c5[1], c5[2], gRules);

   if(!SMC_ConditionsAll(gCond))
     {
      gReason = SMC_FirstFailure(gCond);
      return false;
     }

   gEntry = gCond.entry;
   gSl = gCond.sl;
   gTp1 = gCond.tp1;
   gTp2 = gCond.tp2;
   gRr = gCond.rr;
   return true;
  }

//+------------------------------------------------------------------+
//| Verification des garde-fous avant execution                      |
//+------------------------------------------------------------------+
bool CanTrade()
  {
   if(!gAutoOn) { gBlock = "AUTO TRADING desactive"; return false; }
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED)) { gBlock = "Algo Trading terminal coupe"; return false; }
   if(!MQLInfoInteger(MQL_TRADE_ALLOWED)) { gBlock = "EA non autorise a trader"; return false; }
   if(OpenPositions() >= InpMaxPositions) { gBlock = "Position deja ouverte"; return false; }
   if(InpMaxTradesDay > 0 && TradesToday() >= InpMaxTradesDay)
     { gBlock = "Limite de trades du jour"; return false; }

   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double maxLoss = bal * InpMaxDailyLoss / 100.0;
   if(maxLoss > 0.0 && (DailyResult() + FloatingPL()) <= -maxLoss)
     { gBlock = "Perte journaliere atteinte"; return false; }

   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   if(ask <= 0.0 || bid <= 0.0) { gBlock = "Prix indisponible"; return false; }
   double spreadPct = (ask - bid) / ask * 100.0;
   if(spreadPct > InpMaxSpreadPct)
     { gBlock = StringFormat("Spread %.3f %% > %.3f %%", spreadPct, InpMaxSpreadPct); return false; }

   double margin = 0.0;
   double price = (gFilters.bias > 0) ? ask : bid;
   if(!OrderCalcMargin((gFilters.bias > 0) ? ORDER_TYPE_BUY : ORDER_TYPE_SELL,
                       _Symbol, SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN),
                       price, margin))
     { gBlock = "Marge non calculable"; return false; }
   if(margin > AccountInfoDouble(ACCOUNT_MARGIN_FREE))
     { gBlock = "Marge libre insuffisante"; return false; }

   return true;
  }

//+------------------------------------------------------------------+
//| Perte flottante des positions de cet EA                          |
//+------------------------------------------------------------------+
double FloatingPL()
  {
   double sum = 0.0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong tk = PositionGetTicket(i);
      if(tk == 0) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((int)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;
      sum += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
     }
   return sum;
  }

//+------------------------------------------------------------------+
//| Persistance de l'identifiant du dernier BOS traite               |
//+------------------------------------------------------------------+
string PersistKey()
  {
   return "SMC_LASTBOS_" + _Symbol;
  }

void LoadState()
  {
   gLastBosTime = 0;
   if(GlobalVariableCheck(PersistKey()))
      gLastBosTime = (datetime)GlobalVariableGet(PersistKey());
  }

void SaveState(const datetime bosTime)
  {
   gLastBosTime = bosTime;
   GlobalVariableSet(PersistKey(), (double)bosTime);
  }

//+------------------------------------------------------------------+
//| Persistance de l'etat AUTO TRADING                               |
//| Sans cela, un redemarrage du terminal remettait AUTO sur ON.     |
//+------------------------------------------------------------------+
string AutoKey()
  {
   return "SMC_AUTO_" + _Symbol;
  }

void LoadAutoState()
  {
   if(GlobalVariableCheck(AutoKey()))
      gAutoOn = (GlobalVariableGet(AutoKey()) > 0.5);
   else
      gAutoOn = InpAutoStart;
  }

void SaveAutoState()
  {
   GlobalVariableSet(AutoKey(), gAutoOn ? 1.0 : 0.0);
  }

//+------------------------------------------------------------------+
//| Gestion des positions : TP1 partiel, break-even, trailing        |
//+------------------------------------------------------------------+
void ManagePositions()
  {
   double step     = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   double minVol   = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double bid      = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask      = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double stopLvl  = (double)SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) * _Point;
   if(step <= 0.0) step = 0.01;

   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong tk = PositionGetTicket(i);
      if(tk == 0) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((int)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;

      double open = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl   = PositionGetDouble(POSITION_SL);
      double tp   = PositionGetDouble(POSITION_TP);
      double vol  = PositionGetDouble(POSITION_VOLUME);
      bool isBuy  = ((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      if(vol <= 0.0) continue;

      string kTp1 = "SMC_TP1_" + IntegerToString((int)tk);
      string kRsk = "SMC_RSK_" + IntegerToString((int)tk);
      string kPar = "SMC_PAR_" + IntegerToString((int)tk);
      if(!GlobalVariableCheck(kTp1) || !GlobalVariableCheck(kRsk)) continue;

      double tp1  = GlobalVariableGet(kTp1);
      double risk = GlobalVariableGet(kRsk);
      if(risk <= 0.0) continue;

      double moved = isBuy ? (bid - open) : (open - ask);
      bool partialDone = (GlobalVariableCheck(kPar) && GlobalVariableGet(kPar) > 0.5);

      //--- fermeture partielle a TP1
      if(!partialDone && InpPartialPct > 0.0)
        {
         bool hit = isBuy ? (bid >= tp1) : (ask <= tp1);
         if(hit)
           {
            double closeVol = MathFloor((vol * InpPartialPct / 100.0) / step) * step;
            if(closeVol >= minVol && (vol - closeVol) >= minVol)
              {
               MqlTradeRequest r; MqlTradeResult rr;
               ZeroMemory(r); ZeroMemory(rr);
               r.action       = TRADE_ACTION_DEAL;
               r.position     = tk;
               r.symbol       = _Symbol;
               r.volume       = closeVol;
               r.type         = isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
               r.price        = isBuy ? bid : ask;
               r.deviation    = InpSlippagePoints;
               r.magic        = InpMagic;
               r.comment      = "SMC TP1";
               r.type_filling = FillingMode();
               if(OrderSend(r, rr) && rr.retcode == TRADE_RETCODE_DONE)
                 {
                  GlobalVariableSet(kPar, 1.0);
                  PrintFormat("SMC_EA : #%I64u partiel %.2f ferme a TP1", tk, closeVol);
                 }
               else
                  PrintFormat("SMC_EA : partiel #%I64u refuse retcode %d", tk, rr.retcode);
              }
            else
               GlobalVariableSet(kPar, 1.0);   // volume indivisible : on n'insiste pas
           }
        }

      //--- stop candidat : break-even puis trailing, jamais a la baisse du gain
      double want = sl;
      if(InpTrailStartR > 0.0 && moved >= risk * InpTrailStartR)
        {
         double trail = isBuy ? (bid - risk * InpTrailDistR) : (ask + risk * InpTrailDistR);
         if(isBuy) { if(want <= 0.0 || trail > want) want = trail; }
         else      { if(want <= 0.0 || trail < want) want = trail; }
        }
      if(moved >= risk)
        {
         if(isBuy && (want <= 0.0 || want < open)) want = open;
         if(!isBuy && (want <= 0.0 || want > open)) want = open;
        }
      if(want <= 0.0) want = sl;

      //--- on ne deplace le stop que s'il reduit le risque
      bool better = false;
      if(isBuy)  better = (sl <= 0.0 || want > sl + _Point * 0.5);
      else       better = (sl <= 0.0 || want < sl - _Point * 0.5);
      if(better && MathAbs((isBuy ? bid : ask) - want) >= stopLvl)
        {
         MqlTradeRequest r; MqlTradeResult rr;
         ZeroMemory(r); ZeroMemory(rr);
         r.action   = TRADE_ACTION_SLTP;
         r.position = tk;
         r.symbol   = _Symbol;
         r.sl       = NormalizeDouble(want, _Digits);
         r.tp       = tp;
         if(OrderSend(r, rr))
            PrintFormat("SMC_EA : #%I64u stop deplace a %.2f", tk, r.sl);
         else
            PrintFormat("SMC_EA : deplacement refuse #%I64u retcode %d", tk, rr.retcode);
        }
     }
  }

//+------------------------------------------------------------------+
//| Panneau                                                          |
//+------------------------------------------------------------------+
void Label(const string name, const int x, const int y, const string text,
           const color clr, const int size)
  {
   string o = "SMC_EA_" + name;
   if(ObjectFind(0, o) < 0)
     {
      ObjectCreate(0, o, OBJ_LABEL, 0, 0, 0);
      ObjectSetInteger(0, o, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, o, OBJPROP_ANCHOR, ANCHOR_LEFT_UPPER);
      ObjectSetInteger(0, o, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, o, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, o, OBJPROP_BACK, false);
      ObjectSetString(0, o, OBJPROP_FONT, "Segoe UI");
      ObjectSetInteger(0, o, OBJPROP_FONTSIZE, size);
     }
   ObjectSetInteger(0, o, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, o, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, o, OBJPROP_COLOR, clr);
   ObjectSetString(0, o, OBJPROP_TEXT, text);
  }

void Panel()
  {
   if(!InpShowPanel) { ObjectsDeleteAll(0, "SMC_EA_"); return; }

   const int W = 380, H = 340;
   int X = 0, Y = 0;
   SMC_CornerXY(InpPanelCorner, W, H, X, Y);
   int LX = X + 14;

   string bg = "SMC_EA_BG";
   if(ObjectFind(0, bg) < 0)
     {
      ObjectCreate(0, bg, OBJ_RECTANGLE_LABEL, 0, 0, 0);
      ObjectSetInteger(0, bg, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, bg, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, bg, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, bg, OBJPROP_BACK, false);
      ObjectSetInteger(0, bg, OBJPROP_BORDER_TYPE, BORDER_FLAT);
     }
   ObjectSetInteger(0, bg, OBJPROP_XDISTANCE, X);
   ObjectSetInteger(0, bg, OBJPROP_YDISTANCE, Y);
   ObjectSetInteger(0, bg, OBJPROP_XSIZE, (long)W);
   ObjectSetInteger(0, bg, OBJPROP_YSIZE, (long)H);
   ObjectSetInteger(0, bg, OBJPROP_BGCOLOR, C'17,27,45');
   ObjectSetInteger(0, bg, OBJPROP_COLOR, C'56,88,134');

   int y = Y + 14;
   Label("T", LX, y, "BTCUSD SMC PRO EA", clrWhite, 10); y += 20;
   Label("S", LX, y, gAutoOn ? "AUTO TRADING ON" : "AUTO TRADING OFF",
         gAutoOn ? C'70,200,110' : C'220,80,80', 9); y += 20;

   Label("R1", LX, y, "Tendance H1 : " + SMC_BiasText(gFilters.bias),
         (gFilters.bias != 0) ? C'70,200,110' : C'220,80,80', 8); y += 16;
   Label("R2", LX, y, "SMC M15 : " + (gBreak.dir != 0 ? SMC_BreakText(gBreak) : "aucun"),
         (gBreak.dir != 0) ? C'70,200,110' : C'150,166,188', 8); y += 16;
   Label("R3", LX, y,
         StringFormat("EMA/RSI M5 : %.1f / %.1f", gFilters.rsiM15, gFilters.rsiM5),
         (gCond.c8_rsiM5 ? C'70,200,110' : C'220,80,80'), 8); y += 20;

   Label("R4", LX, y, StringFormat("Solde %.2f  Equity %.2f",
         AccountInfoDouble(ACCOUNT_BALANCE), AccountInfoDouble(ACCOUNT_EQUITY)),
         C'150,166,188', 8); y += 16;
   Label("R5", LX, y, StringFormat("Risque / trade %.2f %%", InpRiskPercent),
         C'150,166,188', 8); y += 16;
   Label("R6", LX, y, StringFormat("Positions ouvertes %d / %d",
         OpenPositions(), InpMaxPositions), C'150,166,188', 8); y += 16;

   double dr = DailyResult();
   Label("R7", LX, y, StringFormat("Resultat du jour %.2f", dr),
         (dr >= 0.0) ? C'70,200,110' : C'220,80,80', 8); y += 20;

   if(gEntry > 0.0)
     {
      Label("R9", LX, y, StringFormat("Entree %.2f  SL %.2f", gEntry, gSl), C'150,166,188', 8);
      y += 16;
      Label("R10", LX, y, StringFormat("TP1 %.2f  TP2 %.2f  RR 1:%.2f", gTp1, gTp2, gRr), C'150,166,188', 8);
      y += 16;
     }

   string mot = (gBlock != "") ? gBlock : ((gReason != "") ? gReason : "Conditions non reunies");
   Label("R8", LX, y, "Refus : " + mot, C'255,170,60', 8); y += 22;

   string btn = "SMC_EA_BTN";
   if(ObjectFind(0, btn) < 0)
     {
      ObjectCreate(0, btn, OBJ_BUTTON, 0, 0, 0);
      ObjectSetInteger(0, btn, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, btn, OBJPROP_XSIZE, 150);
      ObjectSetInteger(0, btn, OBJPROP_YSIZE, 26);
      ObjectSetInteger(0, btn, OBJPROP_FONTSIZE, 9);
      ObjectSetString(0, btn, OBJPROP_FONT, "Segoe UI");
      ObjectSetInteger(0, btn, OBJPROP_BORDER_COLOR, C'56,88,134');
      ObjectSetInteger(0, btn, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, btn, OBJPROP_HIDDEN, true);
     }
   ObjectSetInteger(0, btn, OBJPROP_XDISTANCE, LX);
   ObjectSetInteger(0, btn, OBJPROP_YDISTANCE, y);
   ObjectSetString(0, btn, OBJPROP_TEXT, gAutoOn ? "AUTO : ON" : "AUTO : OFF");
   ObjectSetInteger(0, btn, OBJPROP_BGCOLOR, gAutoOn ? C'28,72,52' : C'90,32,32');
   ObjectSetInteger(0, btn, OBJPROP_COLOR, clrWhite);
   ObjectSetInteger(0, btn, OBJPROP_STATE, false);
  }

//+------------------------------------------------------------------+
//| Clic sur le bouton                                               |
//+------------------------------------------------------------------+
void OnChartEvent(const int id, const long &lparam, const double &dparam,
                  const string &sparam)
  {
   if(id != CHARTEVENT_OBJECT_CLICK) return;
   if(sparam != "SMC_EA_BTN") return;
   gAutoOn = !gAutoOn;
   SaveAutoState();
   PrintFormat("SMC_EA : AUTO TRADING %s (etat conserve apres redemarrage)",
               gAutoOn ? "ACTIVE" : "COUPE");
   Panel();
  }

//+------------------------------------------------------------------+
//| Boucle principale                                                |
//+------------------------------------------------------------------+
void OnTick()
  {
   //--- protection journaliere
   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double maxLoss = bal * InpMaxDailyLoss / 100.0;
   if(InpCloseOnDailyLoss && maxLoss > 0.0 &&
      (DailyResult() + FloatingPL()) <= -maxLoss)
     {
      CloseAll("perte journaliere atteinte");
      gBlock = "Perte journaliere atteinte";
     }

   ManagePositions();

   datetime now = TimeCurrent();
   if(now - gLastPanel >= 1)
     {
      Panel();
      gLastPanel = now;
     }

   //--- une evaluation par bougie M5 cloturee
   datetime bar = iTime(_Symbol, PERIOD_M5, 0);
   if(bar == 0) return;
   if(bar == gLastBar) return;
   gLastBar = bar;

   if(!BuildAnalysis()) return;

   datetime bosTime = iTime(_Symbol, PERIOD_M15, gBreak.bar);
   if(bosTime > 0 && bosTime == gLastBosTime)
     {
      gBlock = "BOS deja exploite";
      return;
     }
   if(!CanTrade()) return;

   int dir = gFilters.bias;
   if(!OpenTrade(dir, gEntry, gSl, gTp2))
      return;

   gLastTradeBar = bar;
   SaveState(bosTime);
  }
//+------------------------------------------------------------------+
