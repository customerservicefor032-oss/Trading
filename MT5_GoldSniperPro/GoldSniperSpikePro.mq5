//+------------------------------------------------------------------+
//| GoldSniperSpikePro.mq5                                           |
//| Spike detector pondere : score 0-100 + classification.           |
//| Scanne l'historique au chargement puis chaque nouvelle bougie.   |
//+------------------------------------------------------------------+
#property copyright "GoldSniperPro"
#property version   "1.10"
#property description "Spike detector pondere : amplitude, corps, cloture, volume."
#property description "Indicateur : aucun ordre n'est envoye."
#property indicator_chart_window
#property indicator_plots 0

input group "Detection"
input int    InpAtrPeriod     = 14;     // periode ATR
input int    InpVolPeriod     = 20;     // periode volume moyen
input double InpMinRangeAtr   = 2.50;   // amplitude minimale (x ATR)
input double InpMinRangeUsd   = 1.20;   // amplitude minimale (dollars)
input int    InpMinScore      = 60;     // score minimum
input group "Historique"
input int    InpHistoryBars   = 500;    // bougies scannees au chargement
input group "Classification"
input double InpNewsRangeAtr  = 4.0;
input double InpBreakoutBody  = 0.60;
input double InpSweepBody     = 0.40;
input group "Affichage"
input int    InpMaxObjects    = 600;
input bool   InpShowInfo      = true;
input color  InpUpColor       = C'70,200,110';
input color  InpDownColor     = C'220,80,80';
input color  InpSweepColor    = C'150,170,200';
input color  InpNewsColor     = C'230,170,60';
input group "Alertes"
input bool   InpAlertPopup    = false;
input bool   InpAlertSound    = false;
input int    InpAlertMinScore = 75;
input string InpSoundFile     = "alert.wav";

int      hAtr     = INVALID_HANDLE;
datetime lastBar  = 0;
int      gSpikes  = 0;
bool     scanned  = false;
string   gLastKind  = "";
int      gLastScore = 0;
datetime gLastTime  = 0;
double   gSumIv     = 0.0;
int      gIvCount   = 0;
datetime gNextTime  = 0;
string   gNextName  = "";
datetime gCalScan   = 0;
datetime gCalAlert  = 0;

int OnInit()
  {
   hAtr = iATR(_Symbol, PERIOD_CURRENT, InpAtrPeriod);
   if(hAtr == INVALID_HANDLE)
     {
      Print("GoldSniperSpikePro : impossible de creer l'ATR.");
      return INIT_FAILED;
     }
   ObjectsDeleteAll(0, "GSPIKEP_");
   scanned = false;
   gSpikes = 0;
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   if(hAtr != INVALID_HANDLE) IndicatorRelease(hAtr);
   ObjectsDeleteAll(0, "GSPIKEP_");
   ChartRedraw();
  }

double AtrAt(const int shift)
  {
   double b[];
   if(CopyBuffer(hAtr, 0, shift, 1, b) != 1) return 0.0;
   return b[0];
  }

double VolAvg(const int shift, const int n)
  {
   long v[];
   if(CopyTickVolume(_Symbol, PERIOD_CURRENT, shift, n, v) != n) return 0.0;
   double s = 0.0;
   for(int i = 0; i < n; i++) s += (double)v[i];
   return (n > 0 ? s / n : 0.0);
  }

void Arrow(const string name, const datetime t, const double price,
           const bool up, const color clr)
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_ARROW, 0, t, price);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
     }
   ObjectSetInteger(0, name, OBJPROP_ARROWCODE, up ? 233 : 234);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_WIDTH, 2);
   ObjectSetInteger(0, name, OBJPROP_TIME, 0, t);
   ObjectSetDouble(0, name, OBJPROP_PRICE, 0, price);
  }

void Label(const string name, const datetime t, const double price,
           const string txt, const color clr, const int size)
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_TEXT, 0, t, price);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
      ObjectSetString(0, name, OBJPROP_FONT, "Segoe UI");
     }
   ObjectSetInteger(0, name, OBJPROP_TIME, 0, t);
   ObjectSetDouble(0, name, OBJPROP_PRICE, 0, price);
   ObjectSetString(0, name, OBJPROP_TEXT, txt);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_FONTSIZE, size);
  }

void LoadNextEvent()
  {
   if(TimeCurrent() - gCalScan < 60) return;
   gCalScan = TimeCurrent();

   MqlCalendarValue vals[];
   int n = CalendarValueHistory(vals, TimeCurrent() - 600, TimeCurrent() + 604800, NULL, "USD");
   if(n <= 0)
     {
      gNextTime = 0;
      gNextName = "";
      return;
     }

   datetime best = 0;
   string   name = "";
   for(int i = 0; i < n; i++)
     {
      MqlCalendarEvent ev;
      if(!CalendarEventById(vals[i].event_id, ev)) continue;
      if(ev.importance != CALENDAR_IMPORTANCE_HIGH) continue;
      if(vals[i].time < TimeCurrent()) continue;
      if(best == 0 || vals[i].time < best)
        {
         best = vals[i].time;
         name = ev.name;
        }
     }
   gNextTime = best;
   gNextName = name;
  }

void PnlLabel(const string name, const int x, const int y, const string txt,
              const color clr, const int size)
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_LABEL, 0, 0, 0);
      ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, name, OBJPROP_ANCHOR, ANCHOR_LEFT_UPPER);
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

void InfoPanel()
  {
   if(!InpShowInfo) return;

   const int W = 300;
   const int H = 258;
   const int X = 10;
   int chartH = (int)ChartGetInteger(0, CHART_HEIGHT_IN_PIXELS);
   int Y = chartH - H - 20;
   if(Y < 40) Y = 40;
   string bg = "GSPIKEP_PANEL";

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
   ObjectSetInteger(0, bg, OBJPROP_BGCOLOR, C'20,26,38');
   ObjectSetInteger(0, bg, OBJPROP_COLOR, C'56,88,134');

   PnlLabel("GSPIKEP_T",  X + 14, Y + 12, "SPIKE DETECTOR", clrWhite, 10);
   PnlLabel("GSPIKEP_ST", X + W - 96, Y + 12, "ACTIF", C'70,200,110', 10);

   PnlLabel("GSPIKEP_L1", X + 14, Y + 42,
            StringFormat("%s   %s", _Symbol, EnumToString((ENUM_TIMEFRAMES)Period())),
            C'200,212,228', 9);
   PnlLabel("GSPIKEP_L2", X + 14, Y + 66,
            StringFormat("Spikes detectes : %d", gSpikes), C'200,212,228', 9);
   PnlLabel("GSPIKEP_L3", X + 14, Y + 90,
            (gLastKind == "" ? "Dernier : aucun"
                             : StringFormat("Dernier : %s %d", gLastKind, gLastScore)),
            C'226,176,88', 9);
   PnlLabel("GSPIKEP_L4", X + 14, Y + 114,
            StringFormat("Seuil %.1fx ATR   score %d", InpMinRangeAtr, InpMinScore),
            C'150,166,188', 9);
   PnlLabel("GSPIKEP_L5", X + 14, Y + 138,
            StringFormat("Historique : %d bougies", InpHistoryBars), C'112,128,150', 9);

   double atr0 = AtrAt(0);
   double press = 0.0;
   if(atr0 > 0.0)
      press = (iHigh(_Symbol, PERIOD_CURRENT, 0) - iLow(_Symbol, PERIOD_CURRENT, 0)) / atr0;
   color pc = (press >= 1.5) ? C'226,176,88' : C'150,166,188';
   PnlLabel("GSPIKEP_L6", X + 14, Y + 162,
            StringFormat("Bougie en cours : %.1fx ATR", press), pc, 9);

   string ivTxt = (gIvCount > 0)
                  ? StringFormat("Intervalle moyen : %.0f bougies", gSumIv / gIvCount)
                  : "Intervalle moyen : -";
   PnlLabel("GSPIKEP_L7", X + 14, Y + 186, ivTxt, C'150,166,188', 9);

   string evTxt;
   color  evClr;
   if(gNextTime > 0)
     {
      long left = (long)(gNextTime - TimeCurrent());
      string cd;
      if(left < 3600)      cd = StringFormat("dans %d min", (int)(left / 60));
      else if(left < 86400) cd = StringFormat("dans %dh%02d", (int)(left / 3600), (int)((left % 3600) / 60));
      else                  cd = StringFormat("dans %d j", (int)(left / 86400));

      long off = (long)(TimeLocal() - TimeCurrent());
      datetime lt = (datetime)((long)gNextTime + off);
      string ds = TimeToString(lt, TIME_DATE);
      string ts = TimeToString(lt, TIME_MINUTES);
      string dm = StringSubstr(ds, 8, 2) + "/" + StringSubstr(ds, 5, 2);
      evTxt = StringFormat("Prochain : %s %s %s - %s", dm, ts, gNextName, cd);
      evClr = (gNextTime - TimeCurrent() <= 1800) ? C'226,120,90' : C'226,176,88';
     }
   else
     {
      evTxt = "Prochain : aucun USD fort (7 j)";
      evClr = C'112,128,150';
     }
   PnlLabel("GSPIKEP_L8", X + 14, Y + 210, evTxt, evClr, 9);

   string ph = "News : aucune";
   color  phc = C'112,128,150';
   if(gNextTime > 0)
     {
      long left = (long)(gNextTime - TimeCurrent());
      if(left > 3600)       { ph = "News : calme";                    phc = C'150,166,188'; }
      else if(left > 900)   { ph = "News : preparation";              phc = C'226,176,88'; }
      else if(left > 0)     { ph = "News : risque - ne pas entrer";    phc = C'226,140,60'; }
      else if(left > -900)  { ph = "News : EN COURS - ne pas trader"; phc = C'220,80,80'; }
      else                  { ph = "News : apres - chercher retest";  phc = C'70,200,110'; }
     }
   PnlLabel("GSPIKEP_L9", X + 14, Y + 234, ph, phc, 9);
  }

bool CheckBar(const int shift, int &score, string &kind, color &clr, bool &up)
  {
   double atr = AtrAt(shift);
   if(atr <= 0.0) return false;

   double h = iHigh(_Symbol, PERIOD_CURRENT, shift);
   double l = iLow(_Symbol, PERIOD_CURRENT, shift);
   double o = iOpen(_Symbol, PERIOD_CURRENT, shift);
   double c = iClose(_Symbol, PERIOD_CURRENT, shift);
   double range = h - l;

   if(range < InpMinRangeUsd) return false;
   double rangeR = range / atr;
   if(rangeR < InpMinRangeAtr) return false;

   double bodyR = MathAbs(c - o) / MathMax(range, 0.0001);
   double closePos = (c - l) / MathMax(range, 0.0001);
   up = (c >= o);

   long tv = iTickVolume(_Symbol, PERIOD_CURRENT, shift);
   double vAvg = VolAvg(shift + 1, InpVolPeriod);
   double volR = (vAvg > 0.0) ? (double)tv / vAvg : 1.0;

   score = 0;
   score += (int)MathMin(35.0, rangeR * 12.0);
   score += (int)MathMin(20.0, bodyR * 20.0);
   double ext = up ? closePos : (1.0 - closePos);
   score += (int)MathMin(15.0, ext * 15.0);
   score += (int)MathMin(20.0, volR * 10.0);
   if(score > 100) score = 100;
   if(score < InpMinScore) return false;

   if(rangeR >= InpNewsRangeAtr)
     {
      kind = "NEWS";
      clr = InpNewsColor;
     }
   else if(bodyR >= InpBreakoutBody && ext >= 0.60)
     {
      kind = "BREAKOUT";
      clr = up ? InpUpColor : InpDownColor;
     }
   else if(bodyR <= InpSweepBody)
     {
      kind = "SWEEP";
      clr = InpSweepColor;
     }
   else
     {
      kind = "MOVE";
      clr = up ? InpUpColor : InpDownColor;
     }
   return true;
  }

void DrawSpike(const int shift, const int score, const string kind,
               const color clr, const bool up)
  {
   double atr = AtrAt(shift);
   double h = iHigh(_Symbol, PERIOD_CURRENT, shift);
   double l = iLow(_Symbol, PERIOD_CURRENT, shift);
   double range = h - l;
   datetime t = iTime(_Symbol, PERIOD_CURRENT, shift);
   string id = IntegerToString((long)t);

   Arrow("GSPIKEP_AR_" + id, t, up ? l : h, up, clr);
   string txt = StringFormat("%s %d - %.1fx", kind, score, (atr > 0 ? range / atr : 0.0));
   Label("GSPIKEP_TX_" + id, t, up ? l - 0.6 * atr : h + 0.6 * atr, txt, clr, 8);
   if(gLastTime > 0)
     {
      double iv = (double)(t - gLastTime) / (double)PeriodSeconds(PERIOD_CURRENT);
      if(iv > 0.0)
        {
         gSumIv += iv;
         gIvCount++;
        }
     }
   gSpikes++;
   gLastKind  = kind;
   gLastScore = score;
   gLastTime  = t;
  }

void ScanHistory()
  {
   int total = Bars(_Symbol, PERIOD_CURRENT);
   int n = MathMin(InpHistoryBars, total - InpAtrPeriod - InpVolPeriod - 2);
   for(int shift = n; shift >= 1; shift--)
     {
      int score = 0;
      string kind = "";
      color clr = clrGray;
      bool up = false;
      if(CheckBar(shift, score, kind, clr, up))
         DrawSpike(shift, score, kind, clr, up);
     }
   InfoPanel();
   ChartRedraw();
  }

int OnCalculate(const int rates_total, const int prev_calculated,
                const datetime &time[], const double &open[], const double &high[],
                const double &low[], const double &close[],
                const long &tick_volume[], const long &volume[], const int &spread[])
  {
   LoadNextEvent();
   InfoPanel();

   if(!scanned)
     {
      ScanHistory();
      scanned = true;
      lastBar = iTime(_Symbol, PERIOD_CURRENT, 0);
      return rates_total;
     }

   datetime t0 = iTime(_Symbol, PERIOD_CURRENT, 0);
   if(t0 == 0) return rates_total;
   if(t0 == lastBar) return rates_total;
   lastBar = t0;

   int score = 0;
   string kind = "";
   color clr = clrGray;
   bool up = false;
   if(!CheckBar(1, score, kind, clr, up)) return rates_total;

   DrawSpike(1, score, kind, clr, up);
   InfoPanel();
   ChartRedraw();

   if(gNextTime > 0 && gCalAlert != gNextTime)
     {
      long left = (long)(gNextTime - TimeCurrent());
      if(left > 0 && left <= 900)
        {
         gCalAlert = gNextTime;
         if(InpAlertPopup) Alert(StringFormat("%s : %s dans %d min",
                                              _Symbol, gNextName, (int)(left / 60)));
         if(InpAlertSound) PlaySound(InpSoundFile);
        }
     }

   if(score >= InpAlertMinScore && (InpAlertPopup || InpAlertSound))
     {
      string msg = StringFormat("GoldSniperSpikePro %s %s %d", _Symbol, kind, score);
      if(InpAlertPopup) Alert(msg);
      if(InpAlertSound) PlaySound(InpSoundFile);
     }

   return rates_total;
  }
//+------------------------------------------------------------------+
