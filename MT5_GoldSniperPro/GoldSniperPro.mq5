//+------------------------------------------------------------------+
//|                                              GoldSniperPro.mq5   |
//|  Indicateur d'analyse et d'alertes pour XAUUSD.                  |
//|  Reproduction fidele de la strategie de GoldSniperPro_Web.       |
//|                                                                  |
//|  INDICATEUR UNIQUEMENT : aucune fonction d'envoi d'ordre,        |
//|  aucune bibliotheque de trading, aucun acces reseau ni compte.   |
//+------------------------------------------------------------------+
#property copyright "GoldSniperPro"
#property version   "1.00"
#property description "Signaux XAUUSD - reproduction de la strategie PWA."
#property description "Indicateur : aucun ordre n'est envoye."
#property indicator_chart_window

//--- mode
enum ENUM_GS_MODE
  {
   GS_M5  = 0,   // M5_SCALPING (stop 1.2 ATR)
   GS_M15 = 1,   // M15_SCALPING (stop 1.5 ATR)
   GS_M1  = 2    // M1_SCALPING (stop 1.0 ATR) - a valider en testeur
  };

//--- parametres
input group             "Mode"
input ENUM_GS_MODE      InpMode              = GS_M15;   // M5 : stop 3.1 $ < minimum 5 $ = bloque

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
input double            InpStopsAtrM1        = 1.0;
input double            InpStopsAtrM5        = 1.2;
input double            InpStopsAtrM15       = 1.5;
input double            InpTp1R              = 1.0;
input double            InpTp2R              = 1.5;
input double            InpTp3R              = 2.0;
input double            InpEntryZoneAtr      = 0.15;
input double            InpMinStopUsd        = 5.0;
input int               InpMaxCandleAgeSeconds = 900;

input group             "Filtres"
input bool              InpSmcGuard          = false;   // aucun apport mesure
input bool              InpNyOnly            = false;  // toutes sessions
input bool              InpRequireH4         = false;   // n'afficher/alerter que si H4 compatible
input int               InpServerGmtOffsetHours = 99;   // 99 = automatique

input group             "Affichage"
input bool              InpShowPotential     = true;
input int               InpPotentialMinScore = 70;
input bool              InpShowLevels        = true;
input bool              InpShowTrailing      = true;    // afficher le stop suiveur (variante testee)
input double            InpTrailAtr          = 2.0;     // multiple ATR du suiveur
input bool              InpShowDashboard     = true;
input int               InpMaxObjects        = 400;

input group             "Alertes"
input bool              InpAlertPopup        = true;
input bool              InpAlertSound        = true;
input bool              InpAlertPush         = false;
input bool              InpAlertOnPotential  = false;
input bool              InpNewsGuard         = true;   // silence autour des annonces USD
input int               InpNewsWindowMin     = 30;     // minutes avant et apres
input bool              InpVerbose           = false;   // ecrire l'etat dans le Journal   // alerte aussi sur POTENTIEL
input string            InpSoundFile         = "alert.wav";

input group             "Couleurs"
input color             InpBuyConfirmed      = clrLime;
input color             InpSellConfirmed     = clrRed;
input color             InpBuyPotential      = clrTeal;
input color             InpSellPotential     = clrMaroon;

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
double   gTrail     = 0;
datetime lastEvalTime = 0;
datetime drawnBar     = 0;

ENUM_TIMEFRAMES tfEntry   = PERIOD_M5;
ENUM_TIMEFRAMES tfConfirm = PERIOD_M15;
ENUM_TIMEFRAMES tfContext = PERIOD_H1;
double          stopsAtr  = 1.2;

datetime lastBarTime  = 0;
datetime lastAlertBar = 0;
datetime lastPotAlertBar = 0;
datetime lastConfTime = 0;
int      lastConfDir   = 0;
int      lastConfScore = 0;
string   objPrefix    = "GSP_";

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
int OnInit()
  {
   if(InpMode == GS_M1)
     {
      tfEntry   = PERIOD_M1;
      tfConfirm = PERIOD_M5;
      tfContext = PERIOD_H1;
      stopsAtr  = InpStopsAtrM1;
     }
   else if(InpMode == GS_M5)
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

   ObjectsDeleteAll(0, objPrefix);
   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   ObjectsDeleteAll(0, objPrefix);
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
      d.gStructure = (d.dir > 0) ? (s.chochUp || (s.bosUp && s.trendUp))
                                 : (s.chochDown || (s.bosDown && s.trendDown));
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
//| Dessin                                                           |
//+------------------------------------------------------------------+
void UiLabel(const string name, const int x, const int y, const string text,
             const color clr, const int size, const string font = "Segoe UI")
  {
   if(ObjectFind(0, name) < 0) ObjectCreate(0, name, OBJ_LABEL, 0, 0, 0);
   ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
   ObjectSetInteger(0, name, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, name, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, name, OBJPROP_FONTSIZE, size);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
   ObjectSetString(0, name, OBJPROP_FONT, font);
   ObjectSetString(0, name, OBJPROP_TEXT, text);
  }

void UiRect(const string name, const int x, const int y, const int w, const int h,
            const color bg, const color border)
  {
   if(ObjectFind(0, name) < 0) ObjectCreate(0, name, OBJ_RECTANGLE_LABEL, 0, 0, 0);
   ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
   ObjectSetInteger(0, name, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, name, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, name, OBJPROP_XSIZE, (long)MathMax(1, w));
   ObjectSetInteger(0, name, OBJPROP_YSIZE, (long)MathMax(1, h));
   ObjectSetInteger(0, name, OBJPROP_BGCOLOR, bg);
   ObjectSetInteger(0, name, OBJPROP_BORDER_TYPE, BORDER_FLAT);
   ObjectSetInteger(0, name, OBJPROP_COLOR, border);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
   ObjectSetInteger(0, name, OBJPROP_BACK, false);
  }

void UiTrend(const string name, const datetime t1, const double p1,
             const datetime t2, const double p2, const color clr,
             const int style, const int width)
  {
   if(ObjectFind(0, name) < 0) ObjectCreate(0, name, OBJ_TREND, 0, t1, p1, t2, p2);
   ObjectMove(0, name, 0, t1, p1);
   ObjectMove(0, name, 1, t2, p2);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_STYLE, style);
   ObjectSetInteger(0, name, OBJPROP_WIDTH, width);
   ObjectSetInteger(0, name, OBJPROP_RAY_RIGHT, false);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
  }

void UiText(const string name, const datetime t, const double price,
            const string text, const color clr, const ENUM_ANCHOR_POINT anchor)
  {
   if(ObjectFind(0, name) < 0) ObjectCreate(0, name, OBJ_TEXT, 0, t, price);
   ObjectMove(0, name, 0, t, price);
   ObjectSetInteger(0, name, OBJPROP_ANCHOR, anchor);
   ObjectSetInteger(0, name, OBJPROP_FONTSIZE, 8);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
   ObjectSetString(0, name, OBJPROP_FONT, "Segoe UI");
   ObjectSetString(0, name, OBJPROP_TEXT, text);
  }

void CheckLine(const string key, const int x, const int y, const bool ok, const string text)
  {
   UiLabel(objPrefix + key + "_M", x, y, ok ? "OK" : "--",
           ok ? C'70,190,110' : C'200,80,80', 8, "Consolas");
   UiLabel(objPrefix + key + "_T", x + 30, y, text,
           ok ? clrWhite : C'145,158,175', 8);
  }

//+------------------------------------------------------------------+
void DrawSignal(const datetime t, const int dir, const bool confirmed,
                const Levels &lv, const int score)
  {
   double atrV = Buf(hAtr, 1);
   if(atrV == EMPTY_VALUE) atrV = 1.0;
   double offset = atrV * 0.9;
   double price = (dir > 0) ? iLow(_Symbol, tfEntry, 1) - offset
                  : iHigh(_Symbol, tfEntry, 1) + offset;

   string id = IntegerToString((long)t) + "_" + IntegerToString(dir);
   string name = objPrefix + "SIG_" + id;
   color main = dir > 0 ? (confirmed ? InpBuyConfirmed : InpBuyPotential)
                        : (confirmed ? InpSellConfirmed : InpSellPotential);

   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_ARROW, 0, t, price);
      ObjectSetInteger(0, name, OBJPROP_ARROWCODE, dir > 0 ? 233 : 234);
      ObjectSetInteger(0, name, OBJPROP_COLOR, main);
      ObjectSetInteger(0, name, OBJPROP_WIDTH, confirmed ? 3 : 1);
      ObjectSetInteger(0, name, OBJPROP_BACK, false);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
      ObjectSetString(0, name, OBJPROP_TOOLTIP,
                      StringFormat("%s %s - score %d\nEntree %.2f\nSL %.2f\nTP1 %.2f\nTP2 %.2f\nTP3 %.2f",
                                   confirmed ? "CONFIRME" : "POTENTIEL",
                                   dir > 0 ? "BUY" : "SELL", score,
                                   lv.entry, lv.stop, lv.tp1, lv.tp2, lv.tp3));
     }

   UiText(objPrefix + "TAG_" + id, t, price,
          StringFormat("%s %d", dir > 0 ? "BUY" : "SELL", score), main,
          dir > 0 ? ANCHOR_LEFT_UPPER : ANCHOR_LEFT_LOWER);

   if(confirmed && InpShowLevels && lv.ok)
     {
      datetime t2 = t + (datetime)(PeriodSeconds(tfEntry) * 24);
      UiTrend(objPrefix + "ENT_" + id, t, lv.entry, t2, lv.entry, clrSilver, STYLE_DOT, 1);
      UiTrend(objPrefix + "SL_"  + id, t, lv.stop,  t2, lv.stop,  clrTomato, STYLE_SOLID, 2);
      UiTrend(objPrefix + "T1_"  + id, t, lv.tp1,   t2, lv.tp1,   clrLime, STYLE_SOLID, 1);
      UiTrend(objPrefix + "T2_"  + id, t, lv.tp2,   t2, lv.tp2,   clrMediumSeaGreen, STYLE_DASH, 1);

      UiText(objPrefix + "E_" + id, t2, lv.entry, StringFormat(" E %.2f", lv.entry), clrSilver, ANCHOR_LEFT);
      UiText(objPrefix + "S_" + id, t2, lv.stop,  StringFormat(" SL %.2f", lv.stop), clrTomato, ANCHOR_LEFT);
      UiText(objPrefix + "P1_" + id, t2, lv.tp1,  StringFormat(" TP1 %.2f", lv.tp1), clrLime, ANCHOR_LEFT);
      UiText(objPrefix + "P2_" + id, t2, lv.tp2,  StringFormat(" TP2 %.2f", lv.tp2), clrMediumSeaGreen, ANCHOR_LEFT);
     }
  }

//+------------------------------------------------------------------+
void DrawDashboard(const Decision &d, const int sess)
  {
   if(!InpShowDashboard) return;

   const int X = 12;
   const int Y = 14;
   const int W = 356;
   const int H = 252;
   UiRect(objPrefix + "DB_BG", X, Y, W, H, C'14,23,38', C'48,74,116');
   UiRect(objPrefix + "DB_TOP", X, Y, W, 3, C'29,111,216', C'29,111,216');

   UiLabel(objPrefix + "DB_TITLE", X + 12, Y + 10, "GOLD SNIPER PRO", clrWhite, 10);

   string stateTxt;
   color stateBg, stateFg;
   if(d.confirmed)
     {
      stateTxt = (d.dir > 0) ? "BUY CONFIRME" : "SELL CONFIRME";
      stateBg = (d.dir > 0) ? C'26,110,60' : C'150,40,40';
      stateFg = clrWhite;
     }
   else if(d.potential)
     {
      stateTxt = (d.dir > 0) ? "BUY POTENTIEL" : "SELL POTENTIEL";
      stateBg = C'120,88,20';
      stateFg = clrWhite;
     }
   else
     {
      stateTxt = "ATTENDRE";
      stateBg = C'46,54,66';
      stateFg = clrSilver;
     }
   UiRect(objPrefix + "DB_BADGE", X + W - 132, Y + 8, 120, 20, stateBg, stateBg);
   UiLabel(objPrefix + "DB_STATE", X + W - 126, Y + 12, stateTxt, stateFg, 8);

   int barX = X + 12;
   int barY = Y + 40;
   int barW = W - 24;
   int barH = 10;
   UiRect(objPrefix + "DB_SBAR", barX, barY, barW, barH, C'30,42,60', C'30,42,60');
   int scoreClamped = (int)MathMax(0, MathMin(100, d.score));
   int fillW = (int)(barW * scoreClamped / 100.0);
   color fillCol = d.score >= InpConfirmScore ? C'52,170,80'
                 : (d.score >= 50 ? C'214,148,36' : C'196,66,66');
   UiRect(objPrefix + "DB_SFILL", barX, barY, (int)MathMax(1, fillW), barH, fillCol, fillCol);

   UiLabel(objPrefix + "DB_SCORE", barX, barY + 14,
           StringFormat("Score %d / 100", d.score), clrWhite, 8);
   string sessTxt = (sess == 3) ? "New York" : (sess == 2) ? "Londres" : (sess == 1) ? "Asie" : "Ferme";
   string sessMode = InpNyOnly ? "NY seule" : "toutes";
   UiLabel(objPrefix + "DB_SESS", barX + barW - 92, barY + 14,
           "Session " + sessTxt + " [" + sessMode + "]",
           (sess == 3) ? C'90,200,120' : clrSilver, 8);

   UiRect(objPrefix + "DB_SEP", barX, Y + 78, barW, 1, C'48,74,116', C'48,74,116');

   int y = Y + 88;
   const int step = 19;
   CheckLine("DB_C1", barX, y, d.gStructure, "Structure BOS / CHOCH"); y += step;
   CheckLine("DB_C2", barX, y, d.gConfirm,   "Confirmation EMA 21 / 50"); y += step;
   CheckLine("DB_C3", barX, y, d.gAdx,       StringFormat("ADX %.1f  (seuil %.0f)", d.adxValue, InpAdxMin)); y += step;
   CheckLine("DB_C4", barX, y, d.gScore,     StringFormat("Score %d  (seuil %d)", d.score, InpConfirmScore)); y += step;
   CheckLine("DB_C5", barX, y, d.gStop,      StringFormat("Stop %.2f $  (min %.0f $)", d.lv.risk, InpMinStopUsd)); y += step;
   CheckLine("DB_C6", barX, y, !d.smcConflict, "Garde Smart Money"); y += step;
   CheckLine("DB_C7", barX, y, d.sessionOk,  "Session New York"); y += step;

   UiRect(objPrefix + "DB_SEP2", barX, Y + H - 34, barW, 1, C'48,74,116', C'48,74,116');
   UiLabel(objPrefix + "DB_REASON", barX, Y + H - 24, d.reason, C'150,166,188', 7);
   bool tfMismatch = ((ENUM_TIMEFRAMES)Period() != tfEntry);
   string modeTxt = StringFormat("%s%s - bougie %s (age %ds) - spread %.2f",
                                 (InpMode == GS_M1) ? "M1" : ((InpMode == GS_M5) ? "M5" : "M15"),
                                 tfMismatch ? "  [!] graphique different" : "",
                                 TimeToString(d.lastBar, TIME_MINUTES), d.barAge,
                                 (d.spreadValue < 0 ? 0.0 : d.spreadValue));
   UiLabel(objPrefix + "DB_MODE", barX, Y + H - 12, modeTxt,
           (tfMismatch || d.barAge > InpMaxCandleAgeSeconds) ? C'210,120,80' : C'110,124,145', 7);
  }

//+------------------------------------------------------------------+
void TrimObjects()
  {
   int total = ObjectsTotal(0, 0, -1);
   if(total <= InpMaxObjects) return;
   int toDelete = total - InpMaxObjects;
   for(int i = 0; i < ObjectsTotal(0, 0, -1) && toDelete > 0; i++)
     {
      string name = ObjectName(0, i, 0, -1);
      if(StringFind(name, objPrefix + "SIG_") == 0 || StringFind(name, objPrefix + "LVL_") == 0)
        {
         ObjectDelete(0, name);
         toDelete--;
         i--;
        }
     }
  }

//+------------------------------------------------------------------+
//| Stop suiveur (variante testee : +49 R/an en backtest, NON prouve).|
//+------------------------------------------------------------------+
double ComputeTrail(const int dir, const datetime sigTime, const double entry)
  {
   if(!InpShowTrailing || dir == 0) return 0;
   int shift = iBarShift(_Symbol, tfEntry, sigTime, false);
   if(shift < 1) return 0;
   bool init = false;
   double trail = 0;
   for(int i = shift; i >= 1; i--)
     {
      double atrI = Buf(hAtr, i);
      double closeI = iClose(_Symbol, tfEntry, i);
      if(atrI == EMPTY_VALUE || closeI <= 0) continue;
      double cand = (dir > 0) ? closeI - InpTrailAtr * atrI : closeI + InpTrailAtr * atrI;
      if(!init)
        {
         trail = cand;
         init = true;
        }
      else
         trail = (dir > 0) ? MathMax(trail, cand) : MathMin(trail, cand);
     }
   return init ? trail : 0;
  }

//+------------------------------------------------------------------+
//| Zone d'entree (InpEntryZoneAtr de la PWA).                       |
//+------------------------------------------------------------------+
void UiZone(const string name, const datetime t1, const double p1,
            const datetime t2, const double p2, const color clr)
  {
   if(ObjectFind(0, name) < 0) ObjectCreate(0, name, OBJ_RECTANGLE, 0, t1, p1, t2, p2);
   ObjectMove(0, name, 0, t1, p1);
   ObjectMove(0, name, 1, t2, p2);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_BACK, true);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
  }

//+------------------------------------------------------------------+
//| Carte attachee au signal : score, entree, SL et TP.              |
//+------------------------------------------------------------------+
void DrawSignalCard(const datetime t, const int dir, const bool confirmed,
                    const Levels &lv, const int score)
  {
   if(!lv.ok) return;

   double atrV = Buf(hAtr, 1);
   if(atrV == EMPTY_VALUE) atrV = 1.0;
   double step = atrV * 0.42;
   double base = (dir > 0) ? iLow(_Symbol, tfEntry, 1) : iHigh(_Symbol, tfEntry, 1);
   double sign = (dir > 0) ? -1.0 : 1.0;
   datetime tx = t + (datetime)(PeriodSeconds(tfEntry) * 2);

   color main = (dir > 0) ? (confirmed ? InpBuyConfirmed : InpBuyPotential)
                          : (confirmed ? InpSellConfirmed : InpSellPotential);

   string id = IntegerToString((long)t) + "_" + IntegerToString(dir);
   string lines[6];
   color  cols[6];

   lines[0] = StringFormat("%s %d", dir > 0 ? "BUY" : "SELL", score);
   cols[0]  = main;
   lines[1] = StringFormat("E %.2f", lv.entry);
   cols[1]  = clrWhite;
   lines[2] = StringFormat("SL %.2f", lv.stop);
   cols[2]  = clrTomato;
   lines[3] = StringFormat("TP1 %.2f", lv.tp1);
   cols[3]  = clrLime;
   lines[4] = StringFormat("TP2 %.2f", lv.tp2);
   cols[4]  = clrMediumSeaGreen;
   lines[5] = StringFormat("TP3 %.2f", lv.tp3);
   cols[5]  = C'96,186,126';

   for(int i = 0; i < 6; i++)
     {
      double p = base + sign * step * (i + 1);
      UiText(objPrefix + "CARD_" + id + "_" + IntegerToString(i), tx, p, lines[i], cols[i], ANCHOR_LEFT);
     }

   double zone = InpEntryZoneAtr * atrV;
   if(zone > 0)
      UiZone(objPrefix + "ZONE_" + id, t, lv.entry - zone, tx, lv.entry + zone, C'58,86,124');
  }

//+------------------------------------------------------------------+
//| Bloc fixe : signal en cours, toujours lisible a l'ecran.         |
//+------------------------------------------------------------------+
void DrawLiveSignal(const Decision &d)
  {
   if(!InpShowDashboard) return;

   const int X = 12;
   const int Y = 278;
   const int W = 356;
   const int H = 196;
   UiRect(objPrefix + "LS_BG", X, Y, W, H, C'14,23,38', C'48,74,116');
   UiLabel(objPrefix + "LS_TITLE", X + 12, Y + 8, "SIGNAL EN COURS", C'120,140,165', 8);

   if(d.dir == 0 || !d.lv.ok)
     {
      UiLabel(objPrefix + "LS_L0", X + 12, Y + 34, "Aucune direction - attendre.", clrSilver, 9);
      for(int i = 1; i < 9; i++)
         UiLabel(objPrefix + "LS_L" + IntegerToString(i), X + 12, Y + 34 + i * 18, "", clrSilver, 9);
      return;
     }

   color main = (d.dir > 0) ? (d.confirmed ? InpBuyConfirmed : InpBuyPotential)
                            : (d.confirmed ? InpSellConfirmed : InpSellPotential);
   UiLabel(objPrefix + "LS_L0", X + 12, Y + 32,
           StringFormat("%s - score %d - %s", d.dir > 0 ? "BUY" : "SELL", d.score,
                        d.confirmed ? "CONFIRME" : "POTENTIEL"), main, 10);
   UiLabel(objPrefix + "LS_L1", X + 12, Y + 54,  StringFormat("Entree  %.2f", d.lv.entry), clrWhite, 9, "Consolas");
   UiLabel(objPrefix + "LS_L2", X + 12, Y + 72,  StringFormat("Stop    %.2f", d.lv.stop),  clrTomato, 9, "Consolas");
   UiLabel(objPrefix + "LS_L3", X + 12, Y + 90,  StringFormat("TP1     %.2f", d.lv.tp1),   clrLime, 9, "Consolas");
   UiLabel(objPrefix + "LS_L4", X + 12, Y + 108, StringFormat("TP2     %.2f", d.lv.tp2),   clrMediumSeaGreen, 9, "Consolas");
   UiLabel(objPrefix + "LS_L5", X + 12, Y + 126, StringFormat("TP3     %.2f", d.lv.tp3),   C'96,186,126', 9, "Consolas");
   if(gTrail > 0)
      UiLabel(objPrefix + "LS_L6", X + 12, Y + 144, StringFormat("Suiveur %.2f", gTrail), clrOrange, 9, "Consolas");
   else
      UiLabel(objPrefix + "LS_L6", X + 12, Y + 144, "Suiveur  --", C'112,128,150', 9, "Consolas");

   string h4Txt = (d.h4Trend > 0) ? "haussier" : ((d.h4Trend < 0) ? "baissier" : "neutre");
   string h4Mark = (d.dir != 0) ? (d.h4Ok ? "compatible" : "contre") : "-";
   UiLabel(objPrefix + "LS_L7", X + 12, Y + 162, StringFormat("H4 %s - %s", h4Txt, h4Mark),
           d.h4Ok ? C'90,200,120' : C'190,130,80', 9, "Consolas");

   if(lastConfDir != 0)
      UiLabel(objPrefix + "LS_L8", X + 12, Y + 180,
              StringFormat("Dernier %s %d - %s", lastConfDir > 0 ? "BUY" : "SELL",
                           lastConfScore, TimeToString(lastConfTime, TIME_MINUTES)),
              C'112,128,150', 8, "Consolas");
   else
      UiLabel(objPrefix + "LS_L8", X + 12, Y + 180, "Dernier : aucun signal confirme", C'112,128,150', 8);
  }

//+------------------------------------------------------------------+
string NewsBlockLabel()
  {
   static string   cached    = "";
   static datetime scannedAt = 0;
   if(!InpNewsGuard) return "";
   datetime cnow = TimeCurrent();
   if(cnow - scannedAt < 30) return cached;
   scannedAt = cnow;
   cached = "";
   long win = (long)InpNewsWindowMin * 60;
   MqlCalendarValue vals[];
   int n = CalendarValueHistory(vals, cnow - win, cnow + win, NULL, "USD");
   for(int i = 0; i < n; i++)
     {
      MqlCalendarEvent ev;
      if(!CalendarEventById(vals[i].event_id, ev)) continue;
      if(ev.importance != CALENDAR_IMPORTANCE_HIGH) continue;
      long diff = (long)vals[i].time - (long)cnow;
      if(diff > -win && diff < win)
        {
         cached = ev.name;
         break;
        }
     }
   return cached;
  }

int OnCalculate(const int rates_total,
                const int prev_calculated,
                const datetime &time[],
                const double &open[],
                const double &high[],
                const double &low[],
                const double &close[],
                const long &tick_volume[],
                const long &volume[],
                const int &spread[])
  {
   datetime barTime = iTime(_Symbol, tfEntry, 0);
   if(barTime == 0) return rates_total;
   bool newBar = (barTime != lastBarTime);
   datetime nowTick = TimeCurrent();
   if(!newBar && (nowTick - lastEvalTime) < 5) return rates_total;
   lastEvalTime = nowTick;

   Decision d;
   if(!Evaluate(d))
     {
      Comment("GoldSniperPro : donnees indisponibles (historique en cours de chargement).");
      return rates_total;   // lastBarTime non consomme : on reessaiera
     }
   lastBarTime = barTime;

   Comment("");

   datetime sigTime = iTime(_Symbol, tfEntry, 1);
   bool gateH4 = (!InpRequireH4) || d.h4Ok;
   if(barTime != drawnBar)
     {
   if(d.confirmed && gateH4)
     {
      DrawSignal(sigTime, d.dir, true, d.lv, d.score);
      DrawSignalCard(sigTime, d.dir, true, d.lv, d.score);
     }
   else if(d.confirmed && !gateH4)
     {
      // signal valide mais H4 contre : affiche en potentiel, sans alerte
      DrawSignal(sigTime, d.dir, false, d.lv, d.score);
      DrawSignalCard(sigTime, d.dir, false, d.lv, d.score);
     }
   else if(d.potential && InpShowPotential && d.score >= InpPotentialMinScore)
     {
      DrawSignal(sigTime, d.dir, false, d.lv, d.score);
      DrawSignalCard(sigTime, d.dir, false, d.lv, d.score);
     }
     drawnBar = barTime;
     }

   gTrail = 0;
   if(d.confirmed && InpShowTrailing)
     {
      gTrail = ComputeTrail(d.dir, sigTime, d.lv.entry);
      if(gTrail > 0)
         UiTrend(objPrefix + "TRAIL_" + IntegerToString((long)sigTime), sigTime, gTrail,
                 TimeCurrent(), gTrail, clrOrange, STYLE_DOT, 2);
     }

   int sess = NySessionOf(sigTime);
   if(InpVerbose)
      PrintFormat("GSP dir=%d score=%d gates[S%d C%d A%d Sc%d St%d] smc=%d sess=%d data=%d age=%ds -> %s",
                  d.dir, d.score, d.gStructure, d.gConfirm, d.gAdx, d.gScore, d.gStop,
                  d.smcConflict, sess, d.dataBlock, d.barAge,
                  d.confirmed ? "CONFIRME" : (d.potential ? "POTENTIEL" : "ATTENDRE"));
   DrawDashboard(d, sess);
   DrawLiveSignal(d);
   TrimObjects();
   ChartRedraw();

   if(d.confirmed)
     {
      lastConfDir = d.dir;
      lastConfScore = d.score;
      lastConfTime = barTime;
     }

   if(d.confirmed && gateH4 && lastAlertBar != barTime)
     {
      lastAlertBar = barTime;
      string newsName = NewsBlockLabel();
      if(newsName != "")
        {
         PrintFormat("GoldSniperPro : alerte retenue, annonce USD %s (+/- %d min).", newsName, InpNewsWindowMin);
         return rates_total;
        }
      string h4n = (d.h4Trend > 0) ? "haussier" : ((d.h4Trend < 0) ? "baissier" : "neutre");
      string msg = StringFormat("GoldSniperPro - %s XAUUSD\nScore %d - entree %.2f - SL %.2f\nTP1 %.2f - TP2 %.2f\nH4 %s%s",
                                d.dir > 0 ? "BUY" : "SELL", d.score,
                                d.lv.entry, d.lv.stop, d.lv.tp1, d.lv.tp2,
                                h4n, d.h4Ok ? " (compatible)" : " (contre)");
      if(InpAlertPopup) Alert(msg);
      if(InpAlertSound) PlaySound(InpSoundFile);
      if(InpAlertPush) SendNotification(msg);
     }
   else if(InpAlertOnPotential && d.potential && !d.confirmed && d.lv.ok
           && d.score >= InpPotentialMinScore && lastPotAlertBar != barTime)
     {
      lastPotAlertBar = barTime;
      string msg2 = StringFormat("GoldSniperPro - POTENTIEL %s XAUUSD\nScore %d - entree %.2f - SL %.2f",
                                 d.dir > 0 ? "BUY" : "SELL", d.score, d.lv.entry, d.lv.stop);
      if(InpAlertPopup) Alert(msg2);
      if(InpAlertSound) PlaySound(InpSoundFile);
      if(InpAlertPush) SendNotification(msg2);
     }

   return rates_total;
  }
//+------------------------------------------------------------------+
