//+------------------------------------------------------------------+
//|                                            GoldSniperTrail.mq5   |
//|  Trailing stop automatique avec affichage sur le graphique       |
//|                                                                  |
//|  Dossier   : MQL5\Experts\     (PAS Indicators)                  |
//|  Graphique : 2e fenetre XAUUSD (1 seul EA par graphique)         |
//+------------------------------------------------------------------+
#property copyright "GoldSniperPro"
#property version   "1.10"

enum ENUM_TRAIL_UNIT
  {
   TRAIL_ATR = 0,   // Distance en ATR
   TRAIL_USD = 1    // Distance en USD
  };

input ENUM_TRAIL_UNIT InpUnit        = TRAIL_ATR;   // Unite de la distance
input double          InpAtrMult     = 1.5;         // Distance en ATR (M15)
input double          InpUsdDist     = 2.0;         // Distance en USD
input double          InpStartProfit = 1.0;         // Demarre a +X USD
input double          InpStepUsd     = 0.20;        // Pas minimum
input int             InpAtrPeriod   = 14;          // Periode ATR
input bool            InpBreakEven   = true;        // Break-even d'abord
input long            InpMagic       = 0;           // 0 = toutes
input bool            InpAllSymbols  = false;       // Toutes les paires
input bool            InpShowPanel   = true;        // Panneau
input bool            InpShowLines   = true;        // Lignes SL

int      hAtr     = INVALID_HANDLE;
datetime lastDraw = 0;

//+------------------------------------------------------------------+
int OnInit()
  {
   hAtr = iATR(_Symbol, PERIOD_M15, InpAtrPeriod);
   Draw();
   Print("GoldSniperTrail demarre sur ", _Symbol);
   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   if(hAtr != INVALID_HANDLE) IndicatorRelease(hAtr);
   ObjectsDeleteAll(0, "GSPTRAIL_");
   ChartRedraw();
  }

//+------------------------------------------------------------------+
double AtrValue()
  {
   if(hAtr == INVALID_HANDLE) return 0.0;
   double b[];
   if(CopyBuffer(hAtr, 0, 1, 1, b) != 1) return 0.0;
   return b[0];
  }

//+------------------------------------------------------------------+
bool Managed(const string sym, const long magic)
  {
   if(!InpAllSymbols && sym != _Symbol) return false;
   if(InpMagic > 0 && magic != InpMagic) return false;
   return true;
  }

//+------------------------------------------------------------------+
int CountManaged()
  {
   int n = 0;
   for(int i = 0; i < PositionsTotal(); i++)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(Managed(PositionGetString(POSITION_SYMBOL),
                 (long)PositionGetInteger(POSITION_MAGIC))) n++;
     }
   return n;
  }

//+------------------------------------------------------------------+
void Label(const string name, const int x, const int y, const string txt,
           const color clr, const int size)
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_LABEL, 0, 0, 0);
      ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
      ObjectSetString(0, name, OBJPROP_FONT, "Segoe UI");
     }
   ObjectSetInteger(0, name, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, name, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, name, OBJPROP_FONTSIZE, size);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetString(0, name, OBJPROP_TEXT, txt);
  }

//+------------------------------------------------------------------+
void DrawPanel()
  {
   if(!InpShowPanel) return;
   bool algoOk = (TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) != 0) &&
                 (MQLInfoInteger(MQL_TRADE_ALLOWED) != 0);
   int n = CountManaged();

   Label("GSPTRAIL_T", 10, 8, "GOLDSNIPER TRAIL", clrWhite, 10);
   Label("GSPTRAIL_S", 10, 26,
         algoOk ? "ACTIF" : "ALGO TRADING DESACTIVE",
         algoOk ? C'70,200,110' : C'220,80,80', 9);
   Label("GSPTRAIL_N", 10, 44,
         StringFormat("%d position(s) suivie(s)", n),
         (n > 0) ? C'255,170,60' : C'150,166,188', 9);

   int y = 62;
   int shown = 0;
   for(int i = PositionsTotal() - 1; i >= 0 && shown < 4; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(!Managed(PositionGetString(POSITION_SYMBOL),
                  (long)PositionGetInteger(POSITION_MAGIC))) continue;
      double profit = PositionGetDouble(POSITION_PROFIT);
      double sl     = PositionGetDouble(POSITION_SL);
      Label(StringFormat("GSPTRAIL_P%d", shown), 10, y,
            StringFormat("#%I64u %+.2f$ SL %.2f", ticket, profit, sl),
            (profit >= 0) ? C'70,200,110' : C'220,80,80', 8);
      y += 16;
      shown++;
     }
   for(int k = shown; k < 4; k++)
      ObjectDelete(0, StringFormat("GSPTRAIL_P%d", k));
  }

//+------------------------------------------------------------------+
void DrawLines()
  {
   if(!InpShowLines) return;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(!Managed(PositionGetString(POSITION_SYMBOL),
                  (long)PositionGetInteger(POSITION_MAGIC))) continue;
      double sl = PositionGetDouble(POSITION_SL);
      if(sl <= 0) continue;
      double profit = PositionGetDouble(POSITION_PROFIT);
      string name = "GSPTRAIL_SL_" + IntegerToString((long)ticket);
      if(ObjectFind(0, name) < 0)
        {
         ObjectCreate(0, name, OBJ_HLINE, 0, 0, sl);
         ObjectSetInteger(0, name, OBJPROP_STYLE, STYLE_DASHDOT);
         ObjectSetInteger(0, name, OBJPROP_WIDTH, 2);
         ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
         ObjectSetInteger(0, name, OBJPROP_BACK, false);
        }
      ObjectSetDouble(0, name, OBJPROP_PRICE, sl);
      ObjectSetInteger(0, name, OBJPROP_COLOR,
                       (profit >= 0) ? C'255,170,60' : C'220,80,80');
      ObjectSetString(0, name, OBJPROP_TEXT,
                      StringFormat("TRAIL %.2f %+.2f$", sl, profit));
     }

   for(int k = ObjectsTotal(0, 0, OBJ_HLINE) - 1; k >= 0; k--)
     {
      string nm = ObjectName(0, k, 0, OBJ_HLINE);
      if(StringFind(nm, "GSPTRAIL_SL_") != 0) continue;
      ulong tk = (ulong)StringToInteger(StringSubstr(nm, 12));
      if(!PositionSelectByTicket(tk)) ObjectDelete(0, nm);
     }
  }

//+------------------------------------------------------------------+
void Draw()
  {
   DrawPanel();
   DrawLines();
   ChartRedraw();
  }

//+------------------------------------------------------------------+
void ModifyStop(const ulong ticket, const string sym, const double newSl, const double tp)
  {
   MqlTradeRequest r;
   MqlTradeResult  rr;
   ZeroMemory(r);
   ZeroMemory(rr);
   int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   r.action   = TRADE_ACTION_SLTP;
   r.symbol   = sym;
   r.position = ticket;
   r.sl       = NormalizeDouble(newSl, dg);
   r.tp       = (tp > 0) ? NormalizeDouble(tp, dg) : 0.0;
   if(!OrderSend(r, rr))
      PrintFormat("GoldSniperTrail : echec #%I64u retcode %d", ticket, rr.retcode);
   else
      PrintFormat("GoldSniperTrail : #%I64u SL -> %.2f", ticket, r.sl);
  }

//+------------------------------------------------------------------+
void ManageAll()
  {
   double atrV = AtrValue();

   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;

      string sym = PositionGetString(POSITION_SYMBOL);
      if(!Managed(sym, (long)PositionGetInteger(POSITION_MAGIC))) continue;

      double profit = PositionGetDouble(POSITION_PROFIT);
      if(profit < InpStartProfit) continue;

      bool   isBuy = ((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      double open  = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl    = PositionGetDouble(POSITION_SL);
      double tp    = PositionGetDouble(POSITION_TP);
      double bid   = SymbolInfoDouble(sym, SYMBOL_BID);
      double ask   = SymbolInfoDouble(sym, SYMBOL_ASK);
      if(bid <= 0 || ask <= 0) continue;

      if(InpBreakEven)
        {
         bool need = isBuy ? (sl < open) : (sl <= 0 || sl > open);
         if(need)
           {
            ModifyStop(ticket, sym, open, tp);
            sl = open;
           }
        }

      double dist;
      if(InpUnit == TRAIL_ATR && sym == _Symbol && atrV > 0)
         dist = InpAtrMult * atrV;
      else
         dist = InpUsdDist;
      if(dist <= 0) continue;

      double want   = isBuy ? (bid - dist) : (ask + dist);
      bool   better = isBuy ? (want > sl + InpStepUsd) : (sl <= 0 || want < sl - InpStepUsd);
      double point  = SymbolInfoDouble(sym, SYMBOL_POINT);
      double stops  = (double)SymbolInfoInteger(sym, SYMBOL_TRADE_STOPS_LEVEL) * point;
      bool   room   = isBuy ? ((bid - want) >= stops) : ((want - ask) >= stops);

      if(better && room) ModifyStop(ticket, sym, want, tp);
     }
  }

//+------------------------------------------------------------------+
void OnTick()
  {
   ManageAll();
   datetime nowTick = TimeCurrent();
   if(nowTick != lastDraw)
     {
      Draw();
      lastDraw = nowTick;
     }
  }
//+------------------------------------------------------------------+
