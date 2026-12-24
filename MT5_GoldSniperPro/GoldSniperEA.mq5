//+------------------------------------------------------------------+
//|                                              GoldSniperPro.mq5   |
//|  Indicateur d'analyse et d'alertes pour XAUUSD.                  |
//|  Reproduction fidele de la strategie de GoldSniperPro_Web.       |
//|                                                                  |
//|  EXPERT ADVISOR : passe des ordres. DEMO UNIQUEMENT par defaut.  |
//|  Meme logique que l'indicateur GoldSniperPro.mq5.                |
//+------------------------------------------------------------------+
#property copyright "GoldSniperPro"
#property version   "1.00"
#property description "Signaux XAUUSD - reproduction de la strategie PWA."

//--- mode
enum ENUM_GS_MODE
  {
   GS_M5  = 0,   // M5_SCALPING (stop 1.2 ATR)
   GS_M15 = 1    // M15_SCALPING (stop 1.5 ATR)
  };

//--- parametres
input group             "Mode"
input ENUM_GS_MODE      InpMode              = GS_M15;   // mode mesure gagnant

input group             "EMA"
input int               InpEmaFast           = 9;
input int               InpEmaMid            = 21;
input int               InpEmaSlow           = 50;
input int               InpEmaTrend          = 200;

input group             "Oscillateurs"
input int               InpRsiPeriod         = 14;
input int               InpAdxPeriod         = 14;
input int               InpAtrPeriod         = 14;

input group             "Seuils"
input double            InpRsiBuyMin         = 52.0;
input double            InpRsiBuyMax         = 70.0;
input double            InpRsiSellMin        = 30.0;
input double            InpRsiSellMax        = 48.0;
input double            InpAdxMin            = 20.0;
input double            InpAdxStrong         = 35.0;
input int               InpDirectionMargin   = 15;
input bool              InpConfirmStrict     = false;  // true = confirmation dans le sens du signal
input int               InpConfirmScore      = 70;

input group             "Spread"
input double            InpMaxSpreadUsd      = 1.5;
input double            InpMaxSpreadAtrRatio = 0.3;

input group             "Structure"
input int               InpSwingSpan         = 2;
input int               InpLookback          = 120;
input int               InpMinCandles        = 60;

input group             "Niveaux"
input double            InpStopsAtrM5        = 1.2;
input double            InpStopsAtrM15       = 1.5;
input double            InpTp1R              = 1.0;
input double            InpTp2R              = 1.5;
input double            InpTp3R              = 2.0;
input double            InpEntryZoneAtr      = 0.15;
input double            InpMinStopUsd        = 5.0;
input int               InpMaxCandleAgeSeconds = 900;

input group             "Filtres"
input bool              InpSmcGuard          = false;  // aucun apport mesure
input bool              InpNewsGuard         = true;   // bloque autour des annonces USD
input int               InpNewsWindowMin     = 30;     // minutes avant et apres
input bool              InpNyOnly            = false;  // toutes sessions : l'Asie rapporte
input int               InpServerGmtOffsetHours = 99;   // 99 = automatique

input group             "Execution"
input double            InpLots              = 0.01;
input bool              InpDemoOnly          = false;   // false = autorise le reel
input int               InpMaxTradesPerDay   = 3;       // 0 = illimite
input bool              InpShowPanel         = true;   // panneau visible au demarrage
input double            InpMaxDailyLossUsd   = 20.0;    // 0 = illimite
input bool              InpCloseOnDailyLoss = true;    // ferme les positions si la perte du jour est atteinte
input double            InpPartialAtR        = 1.0;     // 0 = pas de TP partiel
input double            InpPartialPct        = 50.0;    // % ferme au seuil
input double            InpBreakevenAtR      = 1.0;     // 0 = pas de break-even
input double            InpTrailStartR       = 0.0;     // 0 = trailing desactive
input double            InpTrailAtr          = 1.5;     // distance en ATR
input double            InpTrailStepUsd      = 0.30;    // pas minimum en USD
input int               InpMagic             = 20261218;
input int               InpSlippagePoints    = 30;

input group             "Alertes"
input bool              InpAlertPopup        = true;
input bool              InpAlertPush         = false;

//--- globales
int      hEmaFast   = INVALID_HANDLE;
int      hEmaMid    = INVALID_HANDLE;
int      hEmaSlow   = INVALID_HANDLE;
int      hEmaTrend  = INVALID_HANDLE;
int      hRsi       = INVALID_HANDLE;
int      hAtr       = INVALID_HANDLE;
int      hAdx       = INVALID_HANDLE;
int      hMacdFast  = INVALID_HANDLE;
int      hMacdSlow  = INVALID_HANDLE;
int      hConfFast  = INVALID_HANDLE;
int      hConfSlow  = INVALID_HANDLE;
int      hCtxEma    = INVALID_HANDLE;
int      hH4Fast    = INVALID_HANDLE;
int      hH4Slow    = INVALID_HANDLE;

ENUM_TIMEFRAMES tfEntry   = PERIOD_M5;
ENUM_TIMEFRAMES tfConfirm = PERIOD_M15;
ENUM_TIMEFRAMES tfContext = PERIOD_H1;
double          stopsAtr  = 1.2;

datetime lastBarTime  = 0;
datetime lastPanelTime = 0;
datetime gLastSignalTime = 0;
int      gLastSignalDir   = 0;
int      gLastSignalScore = 0;
int      gActions         = 0;
string   gReason          = "";
string   gBlock           = "";

//--- structures
struct Candle
  {
   datetime t;
   double   o, h, l, c;
  };

struct StructInfo
  {
   bool   trendUp, trendDown;
   bool   bosUp, bosDown, chochUp, chochDown;
   double lastSwingHigh, lastSwingLow;
  };

struct SmcInfo
  {
   bool conflict;
   int  opposing;
   int  bull, bear;
  };

struct Levels
  {
   bool   ok;
   double entry, stop, tp1, tp2, tp3, risk;
  };

struct Decision
  {
   int     dir;          // 1 = BUY, -1 = SELL, 0 = neutre
   bool    confirmed;
   bool    potential;
   int     score;
   bool    dataBlock;
   bool    gateOk;
   bool    sessionOk;
   bool    smcConflict;
   bool    gStructure, gConfirm, gAdx, gScore, gStop;
   double  adxValue;
   double  atrValue;
   double  rsiValue;
   double  spreadValue;
   string  blockReason;
   datetime lastBar;
   int     barAge;
   int     h4Trend;
   bool    h4Ok;
   Levels  lv;
   string  reason;
  };

//+------------------------------------------------------------------+
bool gPanelVisible = true;
bool gPanelDrawn   = false;

void UpdateToggleButton()
  {
   string name = "GSPEA_Toggle";
   int chartW = (int)ChartGetInteger(0, CHART_WIDTH_IN_PIXELS);
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_BUTTON, 0, 0, 0);
      ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_RIGHT_UPPER);
      ObjectSetInteger(0, name, OBJPROP_XSIZE, 108);
      ObjectSetInteger(0, name, OBJPROP_YSIZE, 22);
      ObjectSetInteger(0, name, OBJPROP_BGCOLOR, C'32,42,58');
      ObjectSetInteger(0, name, OBJPROP_BORDER_COLOR, C'56,88,134');
      ObjectSetInteger(0, name, OBJPROP_COLOR, clrWhite);
      ObjectSetInteger(0, name, OBJPROP_FONTSIZE, 9);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
      ObjectSetString(0, name, OBJPROP_FONT, "Segoe UI");
     }
   ObjectSetInteger(0, name, OBJPROP_XDISTANCE, chartW - 118);
   ObjectSetInteger(0, name, OBJPROP_YDISTANCE, 4);
   ObjectSetString(0, name, OBJPROP_TEXT, gPanelVisible ? "MASQUER EA" : "AFFICHER EA");
  }

int OnInit()
  {
   gPanelVisible = InpShowPanel;
   if(InpMode == GS_M5)
     {
      tfEntry   = PERIOD_M5;
      tfConfirm = PERIOD_M15;
      tfContext = PERIOD_H1;
      stopsAtr  = InpStopsAtrM5;
     }
   else
     {
      tfEntry   = PERIOD_M15;
      tfConfirm = PERIOD_H1;
      tfContext = PERIOD_H4;
      stopsAtr  = InpStopsAtrM15;
     }

   hEmaFast  = iMA(_Symbol, tfEntry, InpEmaFast,  0, MODE_EMA, PRICE_CLOSE);
   hEmaMid   = iMA(_Symbol, tfEntry, InpEmaMid,   0, MODE_EMA, PRICE_CLOSE);
   hEmaSlow  = iMA(_Symbol, tfEntry, InpEmaSlow,  0, MODE_EMA, PRICE_CLOSE);
   hEmaTrend = iMA(_Symbol, tfEntry, InpEmaTrend, 0, MODE_EMA, PRICE_CLOSE);
   hMacdFast = iMA(_Symbol, tfEntry, 12, 0, MODE_EMA, PRICE_CLOSE);
   hMacdSlow = iMA(_Symbol, tfEntry, 26, 0, MODE_EMA, PRICE_CLOSE);
   hRsi      = iRSI(_Symbol, tfEntry, InpRsiPeriod, PRICE_CLOSE);
   hAtr      = iATR(_Symbol, tfEntry, InpAtrPeriod);
   hAdx      = iADX(_Symbol, tfEntry, InpAdxPeriod);
   hConfFast = iMA(_Symbol, tfConfirm, InpEmaMid,  0, MODE_EMA, PRICE_CLOSE);
   hConfSlow = iMA(_Symbol, tfConfirm, InpEmaSlow, 0, MODE_EMA, PRICE_CLOSE);
   hCtxEma   = iMA(_Symbol, tfContext, InpEmaSlow, 0, MODE_EMA, PRICE_CLOSE);
   hH4Fast   = iMA(_Symbol, PERIOD_H4, InpEmaSlow,  0, MODE_EMA, PRICE_CLOSE);
   hH4Slow   = iMA(_Symbol, PERIOD_H4, InpEmaTrend, 0, MODE_EMA, PRICE_CLOSE);

   int handles[] = {hEmaFast, hEmaMid, hEmaSlow, hEmaTrend, hMacdFast, hMacdSlow,
                    hRsi, hAtr, hAdx, hConfFast, hConfSlow, hCtxEma, hH4Fast, hH4Slow};
   for(int i = 0; i < ArraySize(handles); i++)
      if(handles[i] == INVALID_HANDLE)
        {
         Print("GoldSniperPro : impossible de creer l'indicateur ", i);
         return INIT_FAILED;
        }

   if((ENUM_TIMEFRAMES)Period() != tfEntry)
      Print("GoldSniperPro : graphique ", EnumToString((ENUM_TIMEFRAMES)Period()),
            " mais mode sur ", EnumToString(tfEntry), ". Place les fleches en temps reel seulement.");

   ObjectsDeleteAll(0, "GSPEA_");        // nettoyage des anciennes versions
   ObjectsDeleteAll(0, "GoldSniperEA_");
   ChartRedraw();
   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
string NewsBlockLabel()
  {
   static string   cached    = "";
   static datetime scannedAt = 0;
   if(!InpNewsGuard) return "";
   datetime now = TimeCurrent();
   if(now - scannedAt < 30) return cached;
   scannedAt = now;
   cached = "";
   long win = (long)InpNewsWindowMin * 60;
   MqlCalendarValue vals[];
   int n = CalendarValueHistory(vals, now - win, now + win, NULL, "USD");
   for(int i = 0; i < n; i++)
     {
      MqlCalendarEvent ev;
      if(!CalendarEventById(vals[i].event_id, ev)) continue;
      if(ev.importance != CALENDAR_IMPORTANCE_HIGH) continue;
      long diff = (long)vals[i].time - (long)now;
      if(diff > -win && diff < win)
        {
         cached = ev.name;
         break;
        }
     }
   return cached;
  }

void OnDeinit(const int reason)
  {
   ObjectsDeleteAll(0, "GoldSniperEA_");
   ChartRedraw();
   if(hEmaFast  != INVALID_HANDLE) IndicatorRelease(hEmaFast);
   if(hEmaMid   != INVALID_HANDLE) IndicatorRelease(hEmaMid);
   if(hEmaSlow  != INVALID_HANDLE) IndicatorRelease(hEmaSlow);
   if(hEmaTrend != INVALID_HANDLE) IndicatorRelease(hEmaTrend);
   if(hMacdFast != INVALID_HANDLE) IndicatorRelease(hMacdFast);
   if(hMacdSlow != INVALID_HANDLE) IndicatorRelease(hMacdSlow);
   if(hRsi      != INVALID_HANDLE) IndicatorRelease(hRsi);
   if(hAtr      != INVALID_HANDLE) IndicatorRelease(hAtr);
   if(hAdx      != INVALID_HANDLE) IndicatorRelease(hAdx);
   if(hConfFast != INVALID_HANDLE) IndicatorRelease(hConfFast);
   if(hConfSlow != INVALID_HANDLE) IndicatorRelease(hConfSlow);
   if(hCtxEma   != INVALID_HANDLE) IndicatorRelease(hCtxEma);
   if(hH4Fast   != INVALID_HANDLE) IndicatorRelease(hH4Fast);
   if(hH4Slow   != INVALID_HANDLE) IndicatorRelease(hH4Slow);
   ChartRedraw();
  }

//+------------------------------------------------------------------+
//| Lecture d'un buffer d'indicateur (0 = barre en formation).       |
//+------------------------------------------------------------------+
double Buf(const int handle, const int shift)
  {
   if(handle == INVALID_HANDLE) return EMPTY_VALUE;
   double b[];
   if(CopyBuffer(handle, 0, shift, 1, b) != 1) return EMPTY_VALUE;
   return b[0];
  }

//+------------------------------------------------------------------+
//| Bougies cloturees du timeframe demande (la barre en cours est    |
//| exclue : index total-1 = derniere bougie terminee).              |
//+------------------------------------------------------------------+
bool LoadCandles(const ENUM_TIMEFRAMES tf, const int count, Candle &out[])
  {
   MqlRates r[];
   int copied = CopyRates(_Symbol, tf, 0, count, r);
   if(copied < 3) return false;
   int n = copied - 1;
   if(ArrayResize(out, n) != n) return false;
   for(int i = 0; i < n; i++)
     {
      out[i].t = r[i].time;
      out[i].o = r[i].open;
      out[i].h = r[i].high;
      out[i].l = r[i].low;
      out[i].c = r[i].close;
     }
   return true;
  }

//+------------------------------------------------------------------+
//| Structure de marche : swings, tendance, BOS / CHOCH.             |
//+------------------------------------------------------------------+
void ComputeStructure(const Candle &c[], const int span, const int lookback, StructInfo &s)
  {
   s.trendUp = false;
   s.trendDown = false;
   s.bosUp = false;
   s.bosDown = false;
   s.chochUp = false;
   s.chochDown = false;
   s.lastSwingHigh = 0;
   s.lastSwingLow = 0;

   int total = ArraySize(c);
   if(total < span * 2 + 3) return;

   int start = (int)MathMax(0, total - lookback);
   int highs[];
   int lows[];
   ArrayResize(highs, 0);
   ArrayResize(lows, 0);

   for(int i = start + span; i < total - span; i++)
     {
      bool isHigh = true;
      bool isLow = true;
      for(int k = 1; k <= span; k++)
        {
         if(!(c[i - k].h < c[i].h && c[i + k].h < c[i].h)) isHigh = false;
         if(!(c[i - k].l > c[i].l && c[i + k].l > c[i].l)) isLow = false;
        }
      if(isHigh)
        {
         int n = ArraySize(highs);
         ArrayResize(highs, n + 1);
         highs[n] = i;
        }
      if(isLow)
        {
         int n = ArraySize(lows);
         ArrayResize(lows, n + 1);
         lows[n] = i;
        }
     }

   int nh = ArraySize(highs);
   int nl = ArraySize(lows);
   if(nh > 0) s.lastSwingHigh = c[highs[nh - 1]].h;
   if(nl > 0) s.lastSwingLow = c[lows[nl - 1]].l;

   double prevHigh = (nh > 1) ? c[highs[nh - 2]].h : 0.0;
   double prevLow = (nl > 1) ? c[lows[nl - 2]].l : 0.0;
   if(nh > 1 && nl > 1)
     {
      if(s.lastSwingHigh > prevHigh && s.lastSwingLow > prevLow) s.trendUp = true;
      else if(s.lastSwingHigh < prevHigh && s.lastSwingLow < prevLow) s.trendDown = true;
     }

   int lastIdx = total - 1;
   double lastClose = c[lastIdx].c;
   if(nh > 0 && highs[nh - 1] < lastIdx && lastClose > s.lastSwingHigh) s.bosUp = true;
   if(nl > 0 && lows[nl - 1] < lastIdx && lastClose < s.lastSwingLow) s.bosDown = true;
   s.chochUp = s.bosUp && s.trendDown;
   s.chochDown = s.bosDown && s.trendUp;
  }

//+------------------------------------------------------------------+
//| Garde Smart Money : ne donne aucun point, peut seulement bloquer.|
//+------------------------------------------------------------------+
void ComputeSmc(const Candle &c[], const double atrV, const double adxV,
                const int dir, const StructInfo &s, const bool guard, SmcInfo &o)
  {
   o.conflict = false;
   o.opposing = 0;
   o.bull = 0;
   o.bear = 0;

   int total = ArraySize(c);
   if(total < 30 || atrV <= 0) return;
   double price = c[total - 1].c;

   // 1. structure
   int structural = (s.bosUp || s.chochUp) ? 1 : ((s.bosDown || s.chochDown) ? -1 : 0);
   if(structural > 0) o.bull++;
   else if(structural < 0) o.bear++;

   // 2. Fair Value Gap : dernier gap non comble
   int from = (int)MathMax(2, total - 40);
   int gapType = 0;
   double gapBottom = 0, gapTop = 0;
   bool gapFound = false;
   double minGap = atrV * 0.15;
   for(int i = from; i < total; i++)
     {
      if(c[i].l > c[i - 2].h)
        {
         double bottom = c[i - 2].h;
         double top = c[i].l;
         if(top - bottom >= minGap)
           {
            gapType = 1;
            gapBottom = bottom;
            gapTop = top;
            gapFound = true;
           }
        }
      else if(c[i].h < c[i - 2].l)
        {
         double bottom = c[i].h;
         double top = c[i - 2].l;
         if(top - bottom >= minGap)
           {
            gapType = -1;
            gapBottom = bottom;
            gapTop = top;
            gapFound = true;
           }
        }
     }
   if(gapFound)
     {
      bool filled = (gapType > 0) ? (price < gapBottom) : (price > gapTop);
      if(!filled)
        {
         if(gapType > 0) o.bull++;
         else o.bear++;
        }
     }

   // 3. Order block : derniere bougie opposee suivie d'une impulsion
   int obFrom = (int)MathMax(1, total - 60);
   int obSide = 0;
   for(int i = obFrom; i < total - 1; i++)
     {
      double impulse = MathAbs(c[i + 1].c - c[i + 1].o);
      if(impulse < atrV * 0.8) continue;
      if(c[i].c < c[i].o && c[i + 1].c > c[i + 1].o && c[i + 1].c > c[i].h) obSide = 1;
      if(c[i].c > c[i].o && c[i + 1].c < c[i + 1].o && c[i + 1].c < c[i].l) obSide = -1;
     }
   if(obSide > 0) o.bull++;
   else if(obSide < 0) o.bear++;

   // 4. Liquidite : extremaux egaux au-dessus et en dessous
   int liqFrom = (int)MathMax(0, total - 80);
   double tol = atrV * 0.2;
   double nearestAbove = 0, nearestBelow = 0;
   for(int i = liqFrom + 2; i < total - 2; i++)
     {
      bool eqH = false;
      bool eqL = false;
      for(int j = liqFrom; j < total; j++)
        {
         if(j == i) continue;
         if(MathAbs(c[j].h - c[i].h) <= tol) eqH = true;
         if(MathAbs(c[j].l - c[i].l) <= tol) eqL = true;
        }
      if(eqH && c[i].h > price && (nearestAbove == 0 || c[i].h < nearestAbove)) nearestAbove = c[i].h;
      if(eqL && c[i].l < price && (nearestBelow == 0 || c[i].l > nearestBelow)) nearestBelow = c[i].l;
     }
   if(nearestAbove > 0 || nearestBelow > 0)
     {
      int side;
      if(nearestBelow > 0 && nearestAbove > 0)
         side = ((price - nearestBelow) <= (nearestAbove - price)) ? 1 : -1;
      else
         side = (nearestBelow > 0) ? 1 : -1;
      if(side > 0) o.bull++;
      else o.bear++;
     }

   // 5. Fausse cassure : vote inverse du piege
   int fbFrom = (int)MathMax(0, total - 12);
   double recentHigh = 0, recentLow = 0;
   bool hasRange = false;
   for(int i = fbFrom; i < total - 1; i++)
     {
      if(!hasRange)
        {
         recentHigh = c[i].h;
         recentLow = c[i].l;
         hasRange = true;
        }
      else
        {
         if(c[i].h > recentHigh) recentHigh = c[i].h;
         if(c[i].l < recentLow) recentLow = c[i].l;
        }
     }
   if(hasRange)
     {
      double body = MathAbs(c[total - 1].c - c[total - 1].o);
      if(c[total - 1].h > recentHigh && c[total - 1].c < recentHigh
         && (c[total - 1].h - recentHigh) > atrV * 0.15 && body < atrV)
         o.bear++;
      else if(c[total - 1].l < recentLow && c[total - 1].c > recentLow
              && (recentLow - c[total - 1].l) > atrV * 0.15 && body < atrV)
         o.bull++;
     }

   o.opposing = (dir > 0) ? o.bear : ((dir < 0) ? o.bull : 0);
   o.conflict = guard && dir != 0 && o.opposing >= 2;
  }

//+------------------------------------------------------------------+
//| Heure de New York avec heure d'ete americaine.                   |
//+------------------------------------------------------------------+
int NthSunday(const int year, const int month, const int n)
  {
   MqlDateTime d;
   d.year = year;
   d.mon = month;
   d.day = 1;
   d.hour = 0;
   d.min = 0;
   d.sec = 0;
   d.day_of_week = 0;
   d.day_of_year = 0;
   datetime first = StructToTime(d);
   MqlDateTime f;
   TimeToStruct(first, f);
   int firstDow = f.day_of_week;
   return 1 + ((7 - firstDow) % 7) + (n - 1) * 7;
  }

bool IsUsDst(const datetime utc)
  {
   MqlDateTime t;
   TimeToStruct(utc, t);
   int y = t.year;
   MqlDateTime s;
   s.year = y;
   s.mon = 3;
   s.day = NthSunday(y, 3, 2);
   s.hour = 7;
   s.min = 0;
   s.sec = 0;
   MqlDateTime e;
   e.year = y;
   e.mon = 11;
   e.day = NthSunday(y, 11, 1);
   e.hour = 6;
   e.min = 0;
   e.sec = 0;
   datetime dstStart = StructToTime(s);
   datetime dstEnd = StructToTime(e);
   return (utc >= dstStart && utc < dstEnd);
  }

int ServerUtcOffset()
  {
   if(InpServerGmtOffsetHours != 99) return InpServerGmtOffsetHours * 3600;
   // TimeGMTOffset() = fuseau du PC, pas du serveur : utiliser l'ecart reel
   return (int)(TimeTradeServer() - TimeGMT());
  }

// 0 = ferme, 1 = Asie, 2 = Londres, 3 = New York
int NySessionOf(const datetime serverTime)
  {
   datetime utc = serverTime - ServerUtcOffset();
   int offset = IsUsDst(utc) ? -4 * 3600 : -5 * 3600;
   MqlDateTime t;
   TimeToStruct(utc + offset, t);
   int dow = t.day_of_week;
   int h = t.hour;
   if(dow == 6) return 0;
   if(dow == 0 && h < 17) return 0;
   if(dow == 5 && h >= 17) return 0;
   if(h >= 8 && h < 17) return 3;
   if(h >= 3 && h < 8) return 2;
   return 1;
  }

//+------------------------------------------------------------------+
//| MACD maison : EMA12 - EMA26, signal EMA 9 (et non SMA).          |
//+------------------------------------------------------------------+
bool ComputeMacd(double &histNow, double &histPrev)
  {
   const int N = 400;
   double fast[], slow[];
   if(CopyBuffer(hMacdFast, 0, 0, N, fast) != N) return false;
   if(CopyBuffer(hMacdSlow, 0, 0, N, slow) != N) return false;

   double line[];
   ArrayResize(line, N);
   int firstValid = -1;
   for(int i = 0; i < N; i++)
     {
      if(fast[i] == EMPTY_VALUE || slow[i] == EMPTY_VALUE)
        {
         line[i] = EMPTY_VALUE;
         continue;
        }
      line[i] = fast[i] - slow[i];
      if(firstValid < 0) firstValid = i;
     }
   if(firstValid < 0) return false;

   int count = N - firstValid;
   if(count < 12) return false;

   double ema[];
   ArrayResize(ema, count);
   double seed = 0;
   for(int i = 0; i < 9; i++) seed += line[firstValid + i];
   seed /= 9.0;
   ema[8] = seed;
   double k = 2.0 / 10.0;
   for(int i = 9; i < count; i++)
      ema[i] = line[firstValid + i] * k + ema[i - 1] * (1.0 - k);

   int closedIdx = count - 2;
   if(closedIdx < 9) return false;
   histNow = line[firstValid + closedIdx] - ema[closedIdx];
   histPrev = line[firstValid + closedIdx - 1] - ema[closedIdx - 1];
   return true;
  }

//+------------------------------------------------------------------+
//| Score : portage exact de factors() du moteur PWA.                |
//+------------------------------------------------------------------+
double Score(const bool buy, const double close,
             const double eF, const double eM, const double eS, const double eT,
             const double rsiV, const double hist, const double prevHist, const double adxV,
             const StructInfo &s, const int confirmDir,
             const double ctxClose, const double ctxEma)
  {
   double sign = buy ? 1.0 : -1.0;
   double pts = 0;

   int cond = 0;
   if(eF != EMPTY_VALUE && eM != EMPTY_VALUE && (eF - eM) * sign > 0) cond++;
   if(eM != EMPTY_VALUE && eS != EMPTY_VALUE && (eM - eS) * sign > 0) cond++;
   if(eS != EMPTY_VALUE && eT != EMPTY_VALUE && (eS - eT) * sign > 0) cond++;
   if(eT != EMPTY_VALUE && (close - eT) * sign > 0) cond++;
   pts += cond * 5.0;

   bool breakout = buy ? (s.bosUp || s.chochUp) : (s.bosDown || s.chochDown);
   bool trendOk = buy ? s.trendUp : s.trendDown;
   if(breakout && trendOk) pts += 20.0;
   else if(breakout || trendOk) pts += 10.0;

   bool rsiOk = buy ? (rsiV >= InpRsiBuyMin && rsiV <= InpRsiBuyMax)
                : (rsiV >= InpRsiSellMin && rsiV <= InpRsiSellMax);
   if(rsiOk) pts += 10.0;

   bool histPos = (hist != EMPTY_VALUE) && (hist * sign > 0);
   bool accel = histPos && prevHist != EMPTY_VALUE && MathAbs(hist) > MathAbs(prevHist);
   if(histPos) pts += 7.0;
   if(accel) pts += 3.0;

   if(adxV >= InpAdxStrong) pts += 15.0;
   else if(adxV > InpAdxMin) pts += 15.0 * (adxV - InpAdxMin) / (InpAdxStrong - InpAdxMin);

   int want = buy ? 1 : -1;
   if(confirmDir == want) pts += 15.0;

   if(ctxClose != EMPTY_VALUE && ctxEma != EMPTY_VALUE && (ctxClose - ctxEma) * sign > 0) pts += 10.0;

   return pts;
  }

//+------------------------------------------------------------------+
void ComputeLevels(const int dir, const double close, const double atrV, Levels &lv)
  {
   lv.ok = false;
   lv.entry = 0;
   lv.stop = 0;
   lv.tp1 = 0;
   lv.tp2 = 0;
   lv.tp3 = 0;
   lv.risk = 0;
   if(dir == 0 || atrV <= 0) return;
   double sign = dir > 0 ? 1.0 : -1.0;
   lv.entry = close;
   lv.stop = close - sign * stopsAtr * atrV;
   lv.risk = MathAbs(close - lv.stop);
   if(lv.risk <= 0) return;
   lv.tp1 = close + sign * InpTp1R * lv.risk;
   lv.tp2 = close + sign * InpTp2R * lv.risk;
   lv.tp3 = close + sign * InpTp3R * lv.risk;
   lv.ok = true;
  }

//+------------------------------------------------------------------+
//| Evaluation complete sur la derniere bougie cloturee.             |
//+------------------------------------------------------------------+
bool Evaluate(Decision &d)
  {
   d.dir = 0;
   d.confirmed = false;
   d.potential = false;
   d.score = 0;
   d.dataBlock = false;
   d.gateOk = false;
   d.sessionOk = false;
   d.smcConflict = false;
   d.reason = "";

   Candle c[];
   if(!LoadCandles(tfEntry, 400, c)) return false;
   int total = ArraySize(c);
   if(total < InpMinCandles)
     {
      d.reason = StringFormat("Historique insuffisant : %d bougies, %d requises.", total, InpMinCandles);
      return true;
     }

   double close = c[total - 1].c;
   double eF = Buf(hEmaFast, 1);
   double eM = Buf(hEmaMid, 1);
   double eS = Buf(hEmaSlow, 1);
   double eT = Buf(hEmaTrend, 1);
   double rsiV = Buf(hRsi, 1);
   double atrV = Buf(hAtr, 1);
   double adxV = Buf(hAdx, 1);

   if(eT == EMPTY_VALUE || rsiV == EMPTY_VALUE || atrV == EMPTY_VALUE || adxV == EMPTY_VALUE)
     {
      d.reason = "Indicateurs incomplets : historique trop court pour EMA200, RSI, ADX et ATR.";
      return true;
     }

   double histNow = EMPTY_VALUE, histPrev = EMPTY_VALUE;
   if(!ComputeMacd(histNow, histPrev))
     {
      d.reason = "MACD indisponible : historique insuffisant.";
      return true;
     }

   StructInfo s;
   ComputeStructure(c, InpSwingSpan, InpLookback, s);

   double confFast = Buf(hConfFast, 1);
   double confSlow = Buf(hConfSlow, 1);
   double confClose = iClose(_Symbol, tfConfirm, 1);
   int confirmDir = 0;
   if(confFast != EMPTY_VALUE && confSlow != EMPTY_VALUE && confClose > 0)
     {
      if(confFast > confSlow && confClose > confFast) confirmDir = 1;
      else if(confFast < confSlow && confClose < confFast) confirmDir = -1;
     }

   double ctxClose = iClose(_Symbol, tfContext, 1);
   double ctxEma = Buf(hCtxEma, 1);

   double buyScore = Score(true, close, eF, eM, eS, eT, rsiV, histNow, histPrev, adxV,
                           s, confirmDir, ctxClose, ctxEma);
   double sellScore = Score(false, close, eF, eM, eS, eT, rsiV, histNow, histPrev, adxV,
                            s, confirmDir, ctxClose, ctxEma);

   if(buyScore - sellScore >= InpDirectionMargin) d.dir = 1;
   else if(sellScore - buyScore >= InpDirectionMargin) d.dir = -1;

   double score = (d.dir == 0) ? MathMax(buyScore, sellScore)
                  : (d.dir > 0 ? buyScore : sellScore);
   d.score = (int)MathRound(MathMax(0.0, MathMin(100.0, score)));

   // 2. donnees
   int closeAge = (int)(TimeCurrent() - (c[total - 1].t + PeriodSeconds(tfEntry)));
   d.barAge = closeAge;
   if(closeAge < 0 || closeAge > InpMaxCandleAgeSeconds)
     {
      d.dataBlock = true;
      d.blockReason = StringFormat("Bougie perimee : %d s sans nouvelle bougie (marche ferme ?)", closeAge);
     }

   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double spread = (ask > 0 && bid > 0 && ask >= bid) ? (ask - bid) : -1.0;
   d.spreadValue = spread;
   d.lastBar = c[total - 1].t;
   if(spread < 0)
     {
      d.dataBlock = true;
      if(d.blockReason == "") d.blockReason = "Spread indisponible : aucun bid/ask recu.";
     }
   else if(spread > InpMaxSpreadUsd)
     {
      d.dataBlock = true;
      if(d.blockReason == "") d.blockReason = StringFormat("Spread %.2f au-dessus du plafond %.2f.", spread, InpMaxSpreadUsd);
     }
   else if(spread > InpMaxSpreadAtrRatio * atrV)
     {
      d.dataBlock = true;
      if(d.blockReason == "") d.blockReason = StringFormat("Spread %.2f > %.0f%% de l'ATR (%.2f).", spread, InpMaxSpreadAtrRatio * 100, atrV);
     }

string newsName = NewsBlockLabel();
     if(newsName != "")
       {
        d.dataBlock = true;
        if(d.blockReason == "") d.blockReason = StringFormat("Annonce USD %s (+/- %d min) : entree bloquee.", newsName, InpNewsWindowMin);
       }

        // 3. portes techniques
   ComputeLevels(d.dir, close, atrV, d.lv);
   d.adxValue = adxV;
   d.atrValue = atrV;
   d.rsiValue = rsiV;
   double h4f = Buf(hH4Fast, 1);
   double h4s = Buf(hH4Slow, 1);
   d.h4Trend = 0;
   if(h4f != EMPTY_VALUE && h4s != EMPTY_VALUE)
      d.h4Trend = (h4f > h4s) ? 1 : ((h4f < h4s) ? -1 : 0);
   d.h4Ok = (d.dir != 0 && d.h4Trend == d.dir);
   d.gStructure = false;
   d.gConfirm = false;
   d.gAdx = false;
   d.gScore = false;
   d.gStop = false;
   if(d.dir != 0)
     {
      d.gStructure = (d.dir > 0) ? ((s.bosUp || s.chochUp) && s.trendUp)
                                 : ((s.bosDown || s.chochDown) && s.trendDown);
      d.gConfirm = InpConfirmStrict ? (confirmDir == d.dir) : (confirmDir != 0);
      d.gAdx = (adxV >= InpAdxMin);
      d.gScore = (d.score >= InpConfirmScore);
      d.gStop = (d.lv.ok && d.lv.risk >= InpMinStopUsd);
     }
   d.gateOk = d.gStructure && d.gConfirm && d.gAdx && d.gScore && d.gStop;

   // 4. garde SMC
   SmcInfo smc;
   ComputeSmc(c, atrV, adxV, d.dir, s, InpSmcGuard, smc);
   d.smcConflict = smc.conflict;

   // 5. session
   int sess = NySessionOf(c[total - 1].t);
   d.sessionOk = (!InpNyOnly) || (sess == 3);

   d.confirmed = (d.dir != 0 && !d.dataBlock && !d.smcConflict && d.gateOk && d.sessionOk);
   d.potential = (d.dir != 0 && !d.confirmed);

   if(d.dir == 0) d.reason = StringFormat("Aucune direction : ecart %.0f points (minimum %d).",
                                             MathAbs(buyScore - sellScore), InpDirectionMargin);
   else if(d.dataBlock) d.reason = (d.blockReason == "" ? "Donnees invalides." : d.blockReason);
   else if(d.smcConflict) d.reason = StringFormat("Conflit SMC : %d modules contre la direction.", smc.opposing);
   else if(!d.sessionOk) d.reason = "Hors session New York.";
   else if(!d.gateOk) d.reason = "Une porte technique manque (structure, confirmation, ADX, score ou stop).";
   else d.reason = "Toutes les conditions sont reunies.";

   return true;
  }

//+------------------------------------------------------------------+
//| Execution des ordres                                             |
//+------------------------------------------------------------------+
bool HasOpenPosition()
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((int)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;
      return true;
     }
   return false;
  }

double PriceDigits(const double price)
  {
   return NormalizeDouble(price, (int)SymbolInfoInteger(_Symbol, SYMBOL_DIGITS));
  }

bool StopsValid(const double price, const double sl, const double tp)
  {
   double point = SymbolInfoDouble(_Symbol, SYMBOL_POINT);
   long level = SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL);
   double minDist = (double)level * point;
   if(minDist <= 0) minDist = 20 * point;
   if(MathAbs(price - sl) < minDist) return false;
   if(MathAbs(tp - price) < minDist) return false;
   return true;
  }

//+------------------------------------------------------------------+
//| Suivi de la journee (limites de securite)                        |
//+------------------------------------------------------------------+
datetime DayStart()
  {
   datetime d = iTime(_Symbol, PERIOD_D1, 0);
   if(d == 0) d = TimeCurrent() - 86400;
   return d;
  }

int TradesToday()
  {
   HistorySelect(DayStart(), TimeCurrent());
   int count = 0;
   for(int i = HistoryDealsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = HistoryDealGetTicket(i);
      if(ticket == 0) continue;
      if(HistoryDealGetString(ticket, DEAL_SYMBOL) != _Symbol) continue;
      if((int)HistoryDealGetInteger(ticket, DEAL_MAGIC) != InpMagic) continue;
      if((ENUM_DEAL_ENTRY)HistoryDealGetInteger(ticket, DEAL_ENTRY) != DEAL_ENTRY_IN) continue;
      count++;
     }
   return count;
  }

double DailyRealized()
  {
   HistorySelect(DayStart(), TimeCurrent());
   double sum = 0;
   for(int i = HistoryDealsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = HistoryDealGetTicket(i);
      if(ticket == 0) continue;
      if(HistoryDealGetString(ticket, DEAL_SYMBOL) != _Symbol) continue;
      if((int)HistoryDealGetInteger(ticket, DEAL_MAGIC) != InpMagic) continue;
      sum += HistoryDealGetDouble(ticket, DEAL_PROFIT)
           + HistoryDealGetDouble(ticket, DEAL_SWAP)
           + HistoryDealGetDouble(ticket, DEAL_COMMISSION);
     }
   return sum;
  }

//+------------------------------------------------------------------+
//| Panneau d'etat de l'EA                                           |
//+------------------------------------------------------------------+
void EaLabel(const string name, const int x, const int y, const string text,
             const color clr, const int size, const string font = "Segoe UI")
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_LABEL, 0, 0, 0);
      ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, name, OBJPROP_ANCHOR, ANCHOR_LEFT_UPPER);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, name, OBJPROP_BACK, false);
      ObjectSetString(0, name, OBJPROP_FONT, font);
      ObjectSetInteger(0, name, OBJPROP_FONTSIZE, size);
     }
   ObjectSetInteger(0, name, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, name, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetString(0, name, OBJPROP_TEXT, text);
  }

void EaBackground(const string name, const int x, const int y, const int w, const int h,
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

bool FindPosition(int &dir, double &vol, double &openPrice, double &sl, double &tp, double &profit)
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((int)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;
      dir = ((int)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY) ? 1 : -1;
      vol = PositionGetDouble(POSITION_VOLUME);
      openPrice = PositionGetDouble(POSITION_PRICE_OPEN);
      sl = PositionGetDouble(POSITION_SL);
      tp = PositionGetDouble(POSITION_TP);
      profit = PositionGetDouble(POSITION_PROFIT);
      return true;
     }
   return false;
  }

void DrawEaPanel()
  {
   UpdateToggleButton();
   if(!gPanelVisible)
     {
      if(gPanelDrawn)
        {
         ObjectsDeleteAll(0, "GoldSniperEA_");
         gPanelDrawn = false;
         ChartRedraw();
        }
      return;
     }
   gPanelDrawn = true;
   const int W = 420;
   const int H = 330;
   const int Y = 30;
   int chartW = (int)ChartGetInteger(0, CHART_WIDTH_IN_PIXELS);
   int X = chartW - W - 20;      // panneau a droite
   if(X < 380) X = 380;          // ne chevauche jamais l'indicateur
   const int LX = X + 14;

   EaBackground("GoldSniperEA_Panel", X, Y, W, H, C'17,27,45', C'56,88,134');

   bool termOk = (TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) != 0);
   bool eaOk   = (MQLInfoInteger(MQL_TRADE_ALLOWED) != 0);
   bool demo   = (AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO);
   bool blocked = (InpDemoOnly && !demo);
   bool active = (termOk && eaOk && !blocked);
   color stc = active ? C'70,200,110' : C'220,80,80';

   EaLabel("GoldSniperEA_Title", LX, 45, "GOLD SNIPER EA", clrWhite, 10);
   string stTxt = active ? (demo ? "ACTIF DEMO" : "ACTIF REEL") : "INACTIF";
   color  stClr = active ? (demo ? C'70,200,110' : C'230,170,60') : C'220,80,80';
   EaLabel("GoldSniperEA_Status", X + W - 130, 45, stTxt, stClr, 10);

   string cur = AccountInfoString(ACCOUNT_CURRENCY);

   EaLabel("GoldSniperEA_Account", LX, 80,
           StringFormat("Compte : %s", (demo ? "DEMO" : "REEL")),
           (demo ? C'70,200,110' : C'226,176,88'), 9);
   EaLabel("GoldSniperEA_Balance", LX, 105,
           StringFormat("Solde %.2f   Equite %.2f   Marge %.2f %s",
                        AccountInfoDouble(ACCOUNT_BALANCE),
                        AccountInfoDouble(ACCOUNT_EQUITY),
                        AccountInfoDouble(ACCOUNT_MARGIN_FREE), cur),
           C'200,212,228', 9);
   EaLabel("GoldSniperEA_Algo", LX, 130,
           StringFormat("Algo terminal : %s     Algo EA : %s",
                        (termOk ? "OUI" : "NON"), (eaOk ? "OUI" : "NON")),
           (termOk && eaOk) ? C'200,212,228' : C'220,120,100', 9);
   EaLabel("GoldSniperEA_Mode", LX, 155,
           StringFormat("Mode %s    Lot %.2f    Magic %d",
                        (InpMode == GS_M5 ? "M5" : "M15"), InpLots, InpMagic),
           C'200,212,228', 9);

   int dir = 0;
   double vol = 0, op = 0, sl = 0, tp = 0, pf = 0;
   if(FindPosition(dir, vol, op, sl, tp, pf))
     {
      EaLabel("GoldSniperEA_Position", LX, 180,
              StringFormat("Position : %s %.2f @ %.2f", (dir > 0 ? "BUY" : "SELL"), vol, op),
              (dir > 0 ? C'70,200,110' : C'220,140,140'), 9);
      EaLabel("GoldSniperEA_Waiting", LX, 205,
              StringFormat("SL %.2f     TP %.2f     P/L %.2f %s", sl, tp, pf, cur),
              (pf >= 0 ? C'70,200,110' : C'220,140,140'), 9);
     }
   else
     {
      EaLabel("GoldSniperEA_Position", LX, 180, "Position : aucune", C'140,156,180', 9);
      EaLabel("GoldSniperEA_Waiting", LX, 205, "En attente d'un signal confirme", C'112,128,150', 9);
     }

   EaLabel("GoldSniperEA_Day", LX, 230,
           StringFormat("Trades du jour %d/%d     P/L %.2f %s", TradesToday(),
                        (InpMaxTradesPerDay > 0 ? InpMaxTradesPerDay : 99),
                        DailyRealized(), cur),
           C'200,212,228', 9);

   if(gLastSignalDir != 0)
      EaLabel("GoldSniperEA_Signal", LX, 255,
              StringFormat("Signal %s %d  a  %s", (gLastSignalDir > 0 ? "BUY" : "SELL"),
                           gLastSignalScore, TimeToString(gLastSignalTime, TIME_MINUTES)),
              C'226,176,88', 9);
   else
      EaLabel("GoldSniperEA_Signal", LX, 255, "Aucun signal depuis le lancement",
              C'112,128,150', 9);

   string info = (gBlock != "") ? gBlock : gReason;
   if(info == "") info = "En attente de la premiere evaluation";
   EaLabel("GoldSniperEA_Reason", LX, 285, info,
           (gBlock != "" ? C'226,176,88' : C'150,166,188'), 9);

   ChartRedraw();
  }

//+------------------------------------------------------------------+
void CloseAllManaged(const string why)
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((int)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;
      double vol = PositionGetDouble(POSITION_VOLUME);
      if(vol <= 0) continue;
      bool isBuy = ((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      MqlTradeRequest r; MqlTradeResult rr;
      ZeroMemory(r); ZeroMemory(rr);
      r.action       = TRADE_ACTION_DEAL;
      r.position     = ticket;
      r.symbol       = _Symbol;
      r.volume       = vol;
      r.type         = isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
      r.price        = isBuy ? SymbolInfoDouble(_Symbol, SYMBOL_BID)
                             : SymbolInfoDouble(_Symbol, SYMBOL_ASK);
      r.deviation    = InpSlippagePoints;
      r.magic        = InpMagic;
      r.comment      = "GoldSniperEA stop jour";
      r.type_filling = FillingMode(_Symbol);
      if(OrderSend(r, rr))
         PrintFormat("GoldSniperEA : #%I64u fermee (%s)", ticket, why);
      else
         PrintFormat("GoldSniperEA : fermeture #%I64u refusee - retcode %d", ticket, rr.retcode);
     }
  }

//+------------------------------------------------------------------+
void ManagePositions()
  {
   if(InpCloseOnDailyLoss && InpMaxDailyLossUsd > 0 &&
      DailyRealized() <= -InpMaxDailyLossUsd)
     {
      static datetime warnedDay = 0;
      if(warnedDay != DayStart())
        {
         warnedDay = DayStart();
         PrintFormat("GoldSniperEA : perte du jour atteinte (%.2f) - positions fermees, arret jusqu'a demain.",
                     DailyRealized());
        }
      CloseAllManaged("perte journaliere atteinte");
      return;
     }

   if(InpPartialAtR <= 0 && InpBreakevenAtR <= 0 && InpTrailStartR <= 0) return;
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   if(ask <= 0 || bid <= 0) return;
   double minVol = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);

   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((int)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;

      long   type  = PositionGetInteger(POSITION_TYPE);
      double open  = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl    = PositionGetDouble(POSITION_SL);
      double tp    = PositionGetDouble(POSITION_TP);
      double vol   = PositionGetDouble(POSITION_VOLUME);
      if(sl <= 0 || vol <= 0) continue;
      double risk = MathAbs(open - sl);
      if(risk <= 0) continue;
      bool   isBuy = (type == POSITION_TYPE_BUY);
      double moved = isBuy ? (bid - open) : (open - ask);

      if(InpBreakevenAtR > 0 && moved >= InpBreakevenAtR * risk)
        {
         bool need = isBuy ? (sl < open) : (sl > open);
         if(need)
           {
            MqlTradeRequest r;
            MqlTradeResult  rr;
            ZeroMemory(r);
            ZeroMemory(rr);
            r.action   = TRADE_ACTION_SLTP;
            r.symbol   = _Symbol;
            r.position = ticket;
            r.sl       = open;
            r.tp       = tp;
            if(OrderSend(r, rr))
               PrintFormat("GoldSniperEA : break-even #%I64u a %.2f", ticket, open);
           }
        }

      sl = PositionGetDouble(POSITION_SL);
      tp = PositionGetDouble(POSITION_TP);
      if(InpTrailStartR > 0 && InpTrailAtr > 0 && moved >= InpTrailStartR * risk)
        {
         double atrNow = Buf(hAtr, 1);
         double stopsLvl = (double)SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) * _Point;
         if(atrNow > 0)
           {
            double dist = InpTrailAtr * atrNow;
            double want = isBuy ? (bid - dist) : (ask + dist);
            bool better = isBuy ? (want > sl + InpTrailStepUsd) : (sl <= 0 || want < sl - InpTrailStepUsd);
            bool room   = isBuy ? ((bid - want) >= stopsLvl) : ((want - ask) >= stopsLvl);
            if(better && room)
              {
               MqlTradeRequest tr;
               MqlTradeResult  trr;
               ZeroMemory(tr);
               ZeroMemory(trr);
               tr.action   = TRADE_ACTION_SLTP;
               tr.symbol   = _Symbol;
               tr.position = ticket;
               tr.sl       = NormalizeDouble(want, _Digits);
               tr.tp       = tp;
               if(OrderSend(tr, trr))
                  PrintFormat("GoldSniperEA : trailing SL %.2f (#%I64u)", want, ticket);
              }
           }
        }

      if(InpPartialAtR > 0 && moved >= InpPartialAtR * risk && vol >= InpLots - 0.0001)
        {
         double closeVol = NormalizeDouble(InpLots * InpPartialPct / 100.0, 2);
         if(closeVol >= minVol && closeVol < vol)
           {
            MqlTradeRequest r;
            MqlTradeResult  rr;
            ZeroMemory(r);
            ZeroMemory(rr);
            r.action       = TRADE_ACTION_DEAL;
            r.symbol       = _Symbol;
            r.position     = ticket;
            r.volume       = closeVol;
            r.type         = isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
            r.price        = isBuy ? bid : ask;
            r.deviation    = InpSlippagePoints;
            r.magic        = InpMagic;
            r.comment      = "GoldSniperEA partiel";
            r.type_filling = FillingMode(_Symbol);
            if(OrderSend(r, rr))
               PrintFormat("GoldSniperEA : TP partiel %.2f lot #%I64u a %.2f", closeVol, ticket, r.price);
           }
        }
     }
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
   ManagePositions();
   datetime nowTick = TimeCurrent();
   if(nowTick - lastPanelTime >= 1)
     {
      DrawEaPanel();
      lastPanelTime = nowTick;
     }

   datetime barTime = iTime(_Symbol, tfEntry, 0);
   if(barTime == 0) return;
   if(barTime == lastBarTime) return;   // une seule evaluation par bougie
   lastBarTime = barTime;

   if(InpDemoOnly && AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO)
     {
      static bool warned = false;
      if(!warned)
        {
         Print("GoldSniperEA : compte REEL detecte. Execution refusee (InpDemoOnly=true).");
         warned = true;
        }
      gBlock = "Compte reel refuse (InpDemoOnly)";
      return;
     }

   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED))
     {
      gBlock = "Algo Trading desactive dans le terminal";
      return;
     }
   if(!MQLInfoInteger(MQL_TRADE_ALLOWED))
     {
      gBlock = "EA non autorise a trader";
      return;
     }
   gBlock = "";
   if(HasOpenPosition())
     {
      gBlock = "Position deja ouverte";
      return;
     }

   if(InpMaxTradesPerDay > 0 && TradesToday() >= InpMaxTradesPerDay)
     {
      static datetime warnedTrades = 0;
      if(warnedTrades != lastBarTime)
        {
         PrintFormat("GoldSniperEA : limite de %d trades/jour atteinte.", InpMaxTradesPerDay);
         warnedTrades = lastBarTime;
        }
      gBlock = "Limite de trades du jour atteinte";
      return;
     }
   if(InpMaxDailyLossUsd > 0 && DailyRealized() <= -InpMaxDailyLossUsd)
     {
      static datetime warnedLoss = 0;
      if(warnedLoss != lastBarTime)
        {
         PrintFormat("GoldSniperEA : perte journaliere %.2f USD atteinte - arret pour la journee.", DailyRealized());
         warnedLoss = lastBarTime;
        }
      gBlock = "Perte journaliere atteinte";
      return;
     }

   Decision d;
   if(!Evaluate(d))
     {
      gReason = "Historique indisponible";
      return;
     }
   gReason = d.reason;

   if(d.confirmed && d.dir != 0)
     {
      gLastSignalDir = d.dir;
      gLastSignalScore = d.score;
      gLastSignalTime = barTime;
     }

   if(!d.confirmed || !d.lv.ok || d.dir == 0)
     {
      if(d.dir != 0 && !d.lv.ok) gBlock = "Niveaux indisponibles (ATR trop faible)";
      return;
     }

   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   if(ask <= 0 || bid <= 0) return;

   double price = PriceDigits((d.dir > 0) ? ask : bid);
   double sl = PriceDigits(d.lv.stop);
   double tp = PriceDigits(d.lv.tp3);   // objectif 2 R

   if(!StopsValid(price, sl, tp))
     {
      PrintFormat("GoldSniperEA : stops trop proches (prix %.2f - SL %.2f - TP %.2f) - ordre annule.",
                  price, sl, tp);
      gBlock = "Stops trop proches du prix";
      return;
     }

   MqlTradeRequest req;
   MqlTradeResult  res;
   ZeroMemory(req);
   ZeroMemory(res);
   req.action       = TRADE_ACTION_DEAL;
   req.symbol       = _Symbol;
   req.volume       = InpLots;
   req.type         = (d.dir > 0) ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   req.price        = price;
   req.sl           = sl;
   req.tp           = tp;
   req.deviation    = InpSlippagePoints;
   req.magic        = InpMagic;
   req.comment      = "GoldSniperEA";
   req.type_filling = FillingMode(_Symbol);

   if(!OrderSend(req, res))
     {
      PrintFormat("GoldSniperEA : OrderSend a echoue - retcode %d (%s)", res.retcode, res.comment);
      return;
     }
   if(res.retcode != TRADE_RETCODE_DONE && res.retcode != TRADE_RETCODE_PLACED)
     {
      PrintFormat("GoldSniperEA : ordre refuse - retcode %d (%s)", res.retcode, res.comment);
      return;
     }

   gActions++;
   PrintFormat("GoldSniperEA : %s %.2f lot a %.2f - SL %.2f - TP %.2f - score %d",
               (d.dir > 0) ? "BUY" : "SELL", InpLots, price, sl, tp, d.score);

   string msg = StringFormat("GoldSniperEA - %s XAUUSD\n%.2f lot a %.2f\nSL %.2f - TP %.2f\nscore %d",
                             (d.dir > 0) ? "BUY" : "SELL", InpLots, price, sl, tp, d.score);
   if(InpAlertPopup) Alert(msg);
   if(InpAlertPush) SendNotification(msg);
  }
//+------------------------------------------------------------------+


void OnChartEvent(const int id, const long &lparam, const double &dparam, const string &sparam)
  {
   if(id != CHARTEVENT_OBJECT_CLICK) return;
   if(sparam != "GSPEA_Toggle") return;
   gPanelVisible = !gPanelVisible;
   ObjectSetInteger(0, sparam, OBJPROP_STATE, false);
   DrawEaPanel();
   ChartRedraw();
  }
