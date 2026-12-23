//+------------------------------------------------------------------+
//|                                            GoldSniperTrail.mq5   |
//|  Trailing stop automatique pour tes positions                    |
//|                                                                  |
//|  IMPORTANT : MetaTrader n'autorise qu'un seul EA par graphique.   |
//|  Place cet EA sur une SECONDE fenetre du meme symbole (XAUUSD),   |
//|  pas sur celle de GoldSniperEA.                                   |
//+------------------------------------------------------------------+
#property copyright "GoldSniperPro"
#property version   "1.00"

enum ENUM_TRAIL_UNIT
  {
   TRAIL_ATR = 0,   // Distance en ATR
   TRAIL_USD = 1    // Distance en USD
  };

input ENUM_TRAIL_UNIT InpUnit        = TRAIL_ATR;  // Unite de la distance
input double          InpAtrMult     = 1.5;        // Distance en ATR (M15)
input double          InpUsdDist     = 2.0;        // Distance en USD
input double          InpStartProfit = 1.0;        // Demarre a +X USD de profit
input double          InpStepUsd     = 0.20;       // Pas minimum de deplacement
input int             InpAtrPeriod   = 14;         // Periode ATR
input bool            InpBreakEven   = true;       // SL a l'entree d'abord
input long            InpMagic       = 0;          // 0 = toutes les positions
input bool            InpAllSymbols  = false;      // true = toutes les paires
input bool            InpShowPanel   = true;       // Panneau d'etat

int      hAtr      = INVALID_HANDLE;
datetime lastPanel = 0;

//+------------------------------------------------------------------+
int OnInit()
  {
   hAtr = iATR(_Symbol, PERIOD_M15, InpAtrPeriod);
   if(hAtr == INVALID_HANDLE)
     {
      Print("GoldSniperTrail : ATR indisponible.");
      return INIT_FAILED;
     }
   Panel();
   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   if(hAtr != INVALID_HANDLE) IndicatorRelease(hAtr);
   ObjectsDeleteAll(0, "GSPTRAIL_");
  }

//+------------------------------------------------------------------+
double AtrValue()
  {
   double b[];
   if(CopyBuffer(hAtr, 0, 1, 1, b) != 1) return 0.0;
   return b[0];
  }

//+------------------------------------------------------------------+
int CountManaged()
  {
   int n = 0;
   for(int i = 0; i < PositionsTotal(); i++)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(!InpAllSymbols && PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      long magic = (long)PositionGetInteger(POSITION_MAGIC);
      if(InpMagic > 0 && magic != InpMagic) continue;
      n++;
     }
   return n;
  }

//+------------------------------------------------------------------+
void Panel()
  {
   string name = "GSPTRAIL_PANEL";
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_LABEL, 0, 0, 0);
      ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, name, OBJPROP_XDISTANCE, 10);
      ObjectSetInteger(0, name, OBJPROP_YDISTANCE, 10);
      ObjectSetInteger(0, name, OBJPROP_FONTSIZE, 9);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetString(0, name, OBJPROP_FONT, "Segoe UI");
     }
   int n = CountManaged();
   ObjectSetString(0, name, OBJPROP_TEXT,
                   StringFormat("GoldSniperTrail - %d position(s) suivie(s)", n));
   ObjectSetInteger(0, name, OBJPROP_COLOR, (n > 0) ? clrLime : clrSilver);
  }

//+------------------------------------------------------------------+
void ModifyStop(const ulong ticket, const string sym, const double newSl, const double tp)
  {
   MqlTradeRequest r;
   MqlTradeResult  rr;
   ZeroMemory(r);
   ZeroMemory(rr);
   r.action   = TRADE_ACTION_SLTP;
   r.symbol   = sym;
   r.position = ticket;
   r.sl       = NormalizeDouble(newSl, (int)SymbolInfoInteger(sym, SYMBOL_DIGITS));
   r.tp       = NormalizeDouble(tp, (int)SymbolInfoInteger(sym, SYMBOL_DIGITS));
   if(!OrderSend(r, rr))
      PrintFormat("GoldSniperTrail : echec modification #%I64u (retcode %d)", ticket, rr.retcode);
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
      if(!InpAllSymbols && sym != _Symbol) continue;

      long magic = (long)PositionGetInteger(POSITION_MAGIC);
      if(InpMagic > 0 && magic != InpMagic) continue;

      double profit = PositionGetDouble(POSITION_PROFIT);
      if(profit < InpStartProfit) continue;

      ENUM_POSITION_TYPE type = (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE);
      bool   isBuy = (type == POSITION_TYPE_BUY);
      double open  = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl    = PositionGetDouble(POSITION_SL);
      double tp    = PositionGetDouble(POSITION_TP);

      double bid = SymbolInfoDouble(sym, SYMBOL_BID);
      double ask = SymbolInfoDouble(sym, SYMBOL_ASK);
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

      double want = isBuy ? (bid - dist) : (ask + dist);
      bool better = isBuy ? (want > sl + InpStepUsd) : (sl <= 0 || want < sl - InpStepUsd);

      double point    = SymbolInfoDouble(sym, SYMBOL_POINT);
      double stopsLvl = (double)SymbolInfoInteger(sym, SYMBOL_TRADE_STOPS_LEVEL) * point;
      bool   room     = isBuy ? ((bid - want) >= stopsLvl) : ((want - ask) >= stopsLvl);

      if(better && room)
         ModifyStop(ticket, sym, want, tp);
     }
  }

//+------------------------------------------------------------------+
void OnTick()
  {
   datetime nowTick = TimeCurrent();
   if(InpShowPanel && nowTick != lastPanel)
     {
      Panel();
      lastPanel = nowTick;
     }
   ManageAll();
  }
//+------------------------------------------------------------------+
