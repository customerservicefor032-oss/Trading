//+------------------------------------------------------------------+
//|                                            GoldSniperTrail.mq5   |
//|  Trailing stop automatique AVEC fermeture reelle du trade        |
//|                                                                  |
//|  Dossier   : MQL5\Experts\     (PAS Indicators)                  |
//|  Graphique : 2e fenetre XAUUSD (1 seul EA par graphique)         |
//+------------------------------------------------------------------+
#property copyright "GoldSniperPro"
#property version   "2.01"

enum ENUM_TRAIL_UNIT
  {
   TRAIL_ATR = 0,   // Distance en ATR
   TRAIL_USD = 1    // Distance en USD
  };

input ENUM_TRAIL_UNIT InpUnit        = TRAIL_USD;   // Unite de la distance
input double          InpAtrMult     = 1.5;         // Distance en ATR (M15)
input double          InpUsdDist     = 0.50;        // Ecart en USD derriere le prix
input double          InpStartMoved  = 0.80;        // Demarre a +X de PRIX (pas de compte)
input double          InpStepUsd     = 0.05;        // Pas minimum
input int             InpAtrPeriod   = 14;          // Periode ATR
input bool            InpBreakEven   = true;        // Break-even d'abord
input bool            InpHardClose   = true;        // Ferme au marche si depasse
input long            InpMagic       = 0;           // 0 = toutes
input bool            InpAllSymbols  = false;       // Toutes les paires
input bool            InpShowPanel   = true;        // Panneau
input bool            InpShowLines   = true;        // Lignes SL
input bool            InpVerbose     = true;        // Journal : pourquoi ca ne bouge pas
input bool            InpTrailEnabled = true;        // Bouton : suivi actif au demarrage

#define GSPT_MAXT 64

int      hAtr     = INVALID_HANDLE;
datetime lastDraw = 0;

datetime gLogTime = 0;
bool     gTrailOn = true;
ulong  gTicket[GSPT_MAXT];
double gLevel[GSPT_MAXT];
bool   gUsed[GSPT_MAXT];

//+------------------------------------------------------------------+
int OnInit()
  {
   hAtr = iATR(_Symbol, PERIOD_M15, InpAtrPeriod);
   ArrayInitialize(gUsed, false);
   gTrailOn = InpTrailEnabled;
   Draw();
   Print("GoldSniperTrail v1.20 demarre sur ", _Symbol);
   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   if(hAtr != INVALID_HANDLE) IndicatorRelease(hAtr);
   ObjectsDeleteAll(0, "GSPTRAIL_");
   ObjectsDeleteAll(0, "GSLINE_");
   ChartRedraw();
  }

//+------------------------------------------------------------------+
double LevelGet(const ulong t)
  {
   for(int i = 0; i < GSPT_MAXT; i++)
      if(gUsed[i] && gTicket[i] == t) return gLevel[i];
   return 0.0;
  }

//+------------------------------------------------------------------+
void LevelSet(const ulong t, const double lvl)
  {
   for(int i = 0; i < GSPT_MAXT; i++)
      if(gUsed[i] && gTicket[i] == t)
        {
         gLevel[i] = lvl;
         return;
        }
   for(int i = 0; i < GSPT_MAXT; i++)
      if(!gUsed[i])
        {
         gUsed[i]   = true;
         gTicket[i] = t;
         gLevel[i]  = lvl;
         return;
        }
  }

//+------------------------------------------------------------------+
void LevelDel(const ulong t)
  {
   for(int i = 0; i < GSPT_MAXT; i++)
      if(gUsed[i] && gTicket[i] == t)
        {
         gUsed[i] = false;
         return;
        }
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
//+------------------------------------------------------------------+
void Pt(const string name, const int x, const int y, const string text,
        const color clr, const int size)
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_LABEL, 0, 0, 0);
      ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, name, OBJPROP_ANCHOR, ANCHOR_LEFT_UPPER);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, name, OBJPROP_BACK, false);
      ObjectSetString(0, name, OBJPROP_FONT, "Segoe UI");
      ObjectSetInteger(0, name, OBJPROP_FONTSIZE, size);
     }
   ObjectSetInteger(0, name, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, name, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetString(0, name, OBJPROP_TEXT, text);
  }

//+------------------------------------------------------------------+
void Bg(const string name, const int x, const int y, const int w, const int h,
        const color bg, const color border)
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_RECTANGLE_LABEL, 0, 0, 0);
      ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, name, OBJPROP_BACK, false);
      ObjectSetInteger(0, name, OBJPROP_BORDER_TYPE, BORDER_FLAT);
     }
   ObjectSetInteger(0, name, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, name, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, name, OBJPROP_XSIZE, (long)w);
   ObjectSetInteger(0, name, OBJPROP_YSIZE, (long)h);
   ObjectSetInteger(0, name, OBJPROP_BGCOLOR, bg);
   ObjectSetInteger(0, name, OBJPROP_COLOR, border);
  }

//+------------------------------------------------------------------+
void DrawPanel()
  {
   if(!InpShowPanel)
     {
      ObjectsDeleteAll(0, "GSPTRAIL_");
      return;
     }
   bool termOk = (TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) != 0);
   bool eaOk   = (MQLInfoInteger(MQL_TRADE_ALLOWED) != 0);
   bool demo   = (AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO);
   bool active = (termOk && eaOk);
   int  n      = CountManaged();

   const int W = 340;
   const int H = 300;
   const int Y = 30;
   int chartW = (int)ChartGetInteger(0, CHART_WIDTH_IN_PIXELS);
   int X = chartW - W - 20;
   if(X < 20) X = 20;
   const int LX = X + 14;

   Bg("GSPTRAIL_BG", X, Y, W, H, C'17,27,45', C'56,88,134');

   Pt("GSPTRAIL_T", LX, Y + 14, "GOLD SNIPER TRAIL", clrWhite, 10);
   Pt("GSPTRAIL_S", X + W - 104, Y + 14,
      active ? (demo ? "ACTIF DEMO" : "ACTIF REEL") : "INACTIF",
      active ? (demo ? C'70,200,110' : C'230,170,60') : C'220,80,80', 9);

   Pt("GSPTRAIL_C", LX, Y + 42,
      StringFormat("Compte : %s", demo ? "DEMO" : "REEL"),
      demo ? C'70,200,110' : C'226,176,88', 9);

   double pt   = SymbolInfoDouble(_Symbol, SYMBOL_POINT);
   double gap  = (InpUnit == TRAIL_USD) ? InpUsdDist : InpAtrMult * AtrValue();
   double mini = MathMax((double)SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL),
                         (double)SymbolInfoInteger(_Symbol, SYMBOL_TRADE_FREEZE_LEVEL)) * pt;
   double sprd = (double)SymbolInfoInteger(_Symbol, SYMBOL_SPREAD) * pt;

   Pt("GSPTRAIL_D", LX, Y + 64,
      StringFormat("Ecart %.2f  |  mini %.2f  |  spread %.2f", gap, mini, sprd),
      (gap >= mini) ? C'150,166,188' : C'255,170,60', 9);
   Pt("GSPTRAIL_E", LX, Y + 84,
      StringFormat("Seuil +%.2f  |  pas %.2f", InpStartMoved, InpStepUsd),
      C'150,166,188', 9);
   Pt("GSPTRAIL_F", LX, Y + 104,
      StringFormat("%d position(s)  |  fermeture %s", n, InpHardClose ? "AUTO" : "BROKER"),
      (n > 0) ? C'255,170,60' : C'150,166,188', 9);

   int y = Y + 134;
   int shown = 0;
   for(int i = PositionsTotal() - 1; i >= 0 && shown < 4; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(!Managed(PositionGetString(POSITION_SYMBOL),
                  (long)PositionGetInteger(POSITION_MAGIC))) continue;
      double profit = PositionGetDouble(POSITION_PROFIT);
      double sl     = PositionGetDouble(POSITION_SL);
      double lvl    = LevelGet(ticket);
      Pt(StringFormat("GSPTRAIL_P%d", shown), LX, y,
         StringFormat("#%I64u  %+.2f  SL %.2f%s", ticket, profit, sl,
                      (lvl > 0) ? "  suit" : ""),
         (profit >= 0) ? C'70,200,110' : C'220,80,80', 9);
      y += 20;
      shown++;
     }
   for(int k = shown; k < 4; k++)
      ObjectDelete(0, StringFormat("GSPTRAIL_P%d", k));

   Pt("GSPTRAIL_FOOT", LX, Y + H - 54,
      !active ? "Algo trading desactive"
              : (gTrailOn ? "Suivi actif - en profit seulement" : "Suivi SUSPENDU"),
      !active ? C'220,80,80' : (gTrailOn ? C'150,166,188' : C'255,170,60'), 8);

   string btn = "GSPTRAIL_BTN";
   if(ObjectFind(0, btn) < 0)
     {
      ObjectCreate(0, btn, OBJ_BUTTON, 0, 0, 0);
      ObjectSetInteger(0, btn, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, btn, OBJPROP_XSIZE, 130);
      ObjectSetInteger(0, btn, OBJPROP_YSIZE, 24);
      ObjectSetInteger(0, btn, OBJPROP_FONTSIZE, 9);
      ObjectSetString(0, btn, OBJPROP_FONT, "Segoe UI");
      ObjectSetInteger(0, btn, OBJPROP_BORDER_COLOR, C'56,88,134');
      ObjectSetInteger(0, btn, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, btn, OBJPROP_HIDDEN, true);
     }
   ObjectSetInteger(0, btn, OBJPROP_XDISTANCE, LX);
   ObjectSetInteger(0, btn, OBJPROP_YDISTANCE, Y + H - 34);
   ObjectSetString(0, btn, OBJPROP_TEXT, gTrailOn ? "TRAIL ACTIF" : "TRAIL COUPE");
   ObjectSetInteger(0, btn, OBJPROP_BGCOLOR, gTrailOn ? C'28,72,52' : C'90,32,32');
   ObjectSetInteger(0, btn, OBJPROP_COLOR, clrWhite);
   ObjectSetInteger(0, btn, OBJPROP_STATE, false);
  }

//+------------------------------------------------------------------+
void DrawLines()
  {
   if(!InpShowLines)
     {
      ObjectsDeleteAll(0, "GSLINE_");
      return;
     }
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(!Managed(PositionGetString(POSITION_SYMBOL),
                  (long)PositionGetInteger(POSITION_MAGIC))) continue;
      double sl   = PositionGetDouble(POSITION_SL);
      double lvl  = LevelGet(ticket);
      double show = (lvl > 0) ? lvl : sl;
      if(show <= 0) continue;
      double profit = PositionGetDouble(POSITION_PROFIT);
      string name = "GSLINE_" + IntegerToString((long)ticket);
      if(ObjectFind(0, name) < 0)
        {
         ObjectCreate(0, name, OBJ_HLINE, 0, 0, show);
         ObjectSetInteger(0, name, OBJPROP_STYLE, STYLE_DASHDOT);
         ObjectSetInteger(0, name, OBJPROP_WIDTH, 2);
         ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
         ObjectSetInteger(0, name, OBJPROP_BACK, false);
        }
      ObjectSetDouble(0, name, OBJPROP_PRICE, show);
      ObjectSetInteger(0, name, OBJPROP_COLOR,
                       (profit >= 0) ? C'255,170,60' : C'220,80,80');
      ObjectSetString(0, name, OBJPROP_TEXT,
                      StringFormat("TRAIL %.2f %+.2f$", show, profit));
     }

   for(int k = ObjectsTotal(0, 0, OBJ_HLINE) - 1; k >= 0; k--)
     {
      string nm = ObjectName(0, k, 0, OBJ_HLINE);
      if(StringFind(nm, "GSLINE_") != 0) continue;
      ulong tk = (ulong)StringToInteger(StringSubstr(nm, 7));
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
bool ModifyStop(const ulong ticket, const string sym, const double newSl, const double tp)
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
     {
      PrintFormat("GoldSniperTrail : modif refusee #%I64u retcode %d", ticket, rr.retcode);
      return false;
     }
   PrintFormat("GoldSniperTrail : #%I64u SL -> %.2f", ticket, r.sl);
   return true;
  }

//+------------------------------------------------------------------+
void CloseNow(const ulong ticket, const string sym, const double vol, const bool isBuy)
  {
   MqlTradeRequest r;
   MqlTradeResult  rr;
   ZeroMemory(r);
   ZeroMemory(rr);
   r.action       = TRADE_ACTION_DEAL;
   r.symbol       = sym;
   r.position     = ticket;
   r.volume       = vol;
   r.type         = isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
   r.price        = isBuy ? SymbolInfoDouble(sym, SYMBOL_BID)
                          : SymbolInfoDouble(sym, SYMBOL_ASK);
   r.deviation    = 30;
   r.comment      = "GoldSniperTrail close";
   r.type_filling = FillingMode(_Symbol);
   if(!OrderSend(r, rr))
      PrintFormat("GoldSniperTrail : FERMETURE refusee #%I64u retcode %d", ticket, rr.retcode);
   else
      PrintFormat("GoldSniperTrail : #%I64u FERMEE a %.2f", ticket, r.price);
  }

//+------------------------------------------------------------------+
void Diag(const ulong ticket, const double moved, const double lvl, const string why)
  {
   if(!InpVerbose) return;
   if(TimeCurrent() - gLogTime < 10) return;
   gLogTime = TimeCurrent();
   PrintFormat("GoldSniperTrail #%I64u deplacement %.2f niveau %.2f -> %s",
               ticket, moved, lvl, why);
  }

//+------------------------------------------------------------------+
void ManageAll()
  {
   if(!gTrailOn) return;
   double atrV = AtrValue();

   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;

      string sym = PositionGetString(POSITION_SYMBOL);
      if(!Managed(sym, (long)PositionGetInteger(POSITION_MAGIC))) continue;

      bool   isBuy  = ((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      double open   = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl     = PositionGetDouble(POSITION_SL);
      double tp     = PositionGetDouble(POSITION_TP);
      double vol    = PositionGetDouble(POSITION_VOLUME);
      double bid    = SymbolInfoDouble(sym, SYMBOL_BID);
      double ask    = SymbolInfoDouble(sym, SYMBOL_ASK);
      if(bid <= 0 || ask <= 0 || vol <= 0) continue;

      // deplacement en PRIX : identique sur compte standard ou cent
      double moved = isBuy ? (bid - open) : (open - ask);
      double lvl   = LevelGet(ticket);

      // 1. fermeture de securite si le niveau a ete traverse
      if(InpHardClose && lvl > 0 && moved > 0)
        {
         bool crossed = isBuy ? (bid <= lvl) : (ask >= lvl);
         if(crossed)
           {
            CloseNow(ticket, sym, vol, isBuy);
            LevelDel(ticket);
            continue;
           }
        }

      // 2. le trailing ne demarre qu'en profit
      if(moved < InpStartMoved)
        {
         Diag(ticket, moved, lvl, StringFormat("ATTENTE deplacement %.2f < seuil %.2f", moved, InpStartMoved));
         continue;
        }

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
      double point  = SymbolInfoDouble(sym, SYMBOL_POINT);
      double stops  = (double)SymbolInfoInteger(sym, SYMBOL_TRADE_STOPS_LEVEL) * point;
      double freeze = (double)SymbolInfoInteger(sym, SYMBOL_TRADE_FREEZE_LEVEL) * point;
      double minD   = MathMax(stops, freeze);
      // ecart trop petit pour le broker : on elargit juste assez
      if(isBuy  && (bid - want) < minD) want = bid - minD - point;
      if(!isBuy && (want - ask) < minD) want = ask + minD + point;
      // le niveau ne recule jamais sous l'entree : securite = profit seulement
      if(isBuy  && want < open) want = open;
      if(!isBuy && want > open) want = open;

      bool better = (lvl <= 0) || (isBuy ? (want > lvl + InpStepUsd)
                                         : (want < lvl - InpStepUsd));
      if(better)
        {
         LevelSet(ticket, want);
         ModifyStop(ticket, sym, want, tp);
        }
      else
         Diag(ticket, moved, lvl, StringFormat("PAS DE GAIN want %.2f (mini %.2f)", want, minD));
     }

   // 3. purge des tickets fermes
   for(int i = 0; i < GSPT_MAXT; i++)
      if(gUsed[i] && !PositionSelectByTicket(gTicket[i])) gUsed[i] = false;
  }

//+------------------------------------------------------------------+
void OnChartEvent(const int id, const long &lparam, const double &dparam,
                  const string &sparam)
  {
   if(id != CHARTEVENT_OBJECT_CLICK) return;
   if(sparam != "GSPTRAIL_BTN") return;
   gTrailOn = !gTrailOn;
   PrintFormat("GoldSniperTrail : suivi %s", gTrailOn ? "ACTIVE" : "COUPE");
   Draw();
  }

//+------------------------------------------------------------------+
ENUM_ORDER_TYPE_FILLING FillingMode(const string sym)
  {
   uint f = (uint)SymbolInfoInteger(sym, SYMBOL_FILLING_MODE);
   if((f & SYMBOL_FILLING_FOK) != 0) return ORDER_FILLING_FOK;
   if((f & SYMBOL_FILLING_IOC) != 0) return ORDER_FILLING_IOC;
   return ORDER_FILLING_RETURN;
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
