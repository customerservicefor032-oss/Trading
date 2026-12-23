//+------------------------------------------------------------------+
//| GoldSniperSpike.mq5                                              |
//| Detecteur de spikes XAUUSD : bougies larges + mouvements rapides.|
//| Indicateur visuel : aucun ordre n'est envoye.                    |
//+------------------------------------------------------------------+
#property copyright "GoldSniperPro"
#property version   "1.00"
#property description "Detecteur de spikes : bougie >= N x ATR ou mouvement rapide."
#property description "Indicateur : aucun ordre n'est envoye."
#property indicator_chart_window
#property indicator_plots 0

input group "Detection"
input int    InpAtrPeriod     = 14;     // periode ATR
input double InpRangeAtrMult  = 2.5;    // bougie >= N x ATR
input double InpMoveAtrMult   = 3.0;    // mouvement >= N x ATR
input int    InpMoveBars      = 3;      // sur combien de bougies
input double InpMinRangeUsd   = 1.50;   // amplitude minimale en dollars
input group "Affichage"
input int    InpMaxObjects    = 400;    // nombre maximum d'objets
input color  InpUpColor       = C'70,200,110';
input color  InpDownColor     = C'220,80,80';
input group "Alertes"
input bool   InpAlertPopup    = true;
input bool   InpAlertSound    = true;
input string InpSoundFile     = "alert.wav";

int      hAtr     = INVALID_HANDLE;
datetime lastBar  = 0;
int      gCount   = 0;

//+------------------------------------------------------------------+
int OnInit()
  {
   hAtr = iATR(_Symbol, PERIOD_CURRENT, InpAtrPeriod);
   if(hAtr == INVALID_HANDLE)
     {
      Print("GoldSniperSpike : impossible de creer l'ATR.");
      return INIT_FAILED;
     }
   ObjectsDeleteAll(0, "GSPIKE_");
   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   if(hAtr != INVALID_HANDLE) IndicatorRelease(hAtr);
   ObjectsDeleteAll(0, "GSPIKE_");
   ChartRedraw();
  }

//+------------------------------------------------------------------+
double AtrAt(const int shift)
  {
   double b[];
   if(CopyBuffer(hAtr, 0, shift, 1, b) != 1) return 0.0;
   return b[0];
  }

//+------------------------------------------------------------------+
void Arrow(const string name, const datetime t, const double price, const bool up)
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_ARROW, 0, t, price);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
     }
   ObjectSetInteger(0, name, OBJPROP_ARROWCODE, up ? 233 : 234);
   ObjectSetInteger(0, name, OBJPROP_COLOR, up ? InpUpColor : InpDownColor);
   ObjectSetInteger(0, name, OBJPROP_WIDTH, 2);
   ObjectSetInteger(0, name, OBJPROP_TIME, 0, t);
   ObjectSetDouble(0, name, OBJPROP_PRICE, 0, price);
  }

//+------------------------------------------------------------------+
void Label(const string name, const datetime t, const double price,
           const string txt, const color clr)
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_TEXT, 0, t, price);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, name, OBJPROP_FONTSIZE, 8);
      ObjectSetString(0, name, OBJPROP_FONT, "Segoe UI");
     }
   ObjectSetInteger(0, name, OBJPROP_TIME, 0, t);
   ObjectSetDouble(0, name, OBJPROP_PRICE, 0, price);
   ObjectSetString(0, name, OBJPROP_TEXT, txt);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
  }

//+------------------------------------------------------------------+
void CleanOld()
  {
   int total = ObjectsTotal(0, 0, -1);
   if(total <= InpMaxObjects) return;
   for(int i = total - 1; i >= 0; i--)
     {
      string name = ObjectName(0, i, 0, -1);
      if(StringFind(name, "GSPIKE_") != 0) continue;
      ObjectDelete(0, name);
      gCount--;
      if(gCount <= InpMaxObjects) break;
     }
  }

//+------------------------------------------------------------------+
int OnCalculate(const int rates_total, const int prev_calculated,
                const datetime &time[], const double &open[], const double &high[],
                const double &low[], const double &close[],
                const long &tick_volume[], const long &volume[], const int &spread[])
  {
   datetime t0 = iTime(_Symbol, PERIOD_CURRENT, 0);
   if(t0 == 0) return rates_total;
   if(t0 == lastBar) return rates_total;
   lastBar = t0;

   const int shift = 1;
   double atr = AtrAt(shift);
   if(atr <= 0.0) return rates_total;

   double h = iHigh(_Symbol, PERIOD_CURRENT, shift);
   double l = iLow(_Symbol, PERIOD_CURRENT, shift);
   double o = iOpen(_Symbol, PERIOD_CURRENT, shift);
   double c = iClose(_Symbol, PERIOD_CURRENT, shift);
   double range = h - l;

   bool rangeSpike = (range >= InpRangeAtrMult * atr) && (range >= InpMinRangeUsd);

   bool moveSpike = false;
   double cN = iClose(_Symbol, PERIOD_CURRENT, shift + InpMoveBars);
   if(cN > 0.0)
      moveSpike = (MathAbs(c - cN) >= InpMoveAtrMult * atr);

   if(!rangeSpike && !moveSpike) return rates_total;

   bool up = (c >= o);
   datetime t = iTime(_Symbol, PERIOD_CURRENT, shift);
   string id = IntegerToString((long)t);

   Arrow("GSPIKE_AR_" + id, t, up ? l : h, up);
   string txt = StringFormat("%s %.2f (%.1fx ATR)",
                             (up ? "SPIKE UP" : "SPIKE DOWN"),
                             range, (atr > 0 ? range / atr : 0.0));
   Label("GSPIKE_TX_" + id, t, up ? l - 0.6 * atr : h + 0.6 * atr, txt,
         up ? InpUpColor : InpDownColor);

   gCount += 2;
   CleanOld();
   ChartRedraw();

   if(InpAlertPopup || InpAlertSound)
     {
      string msg = StringFormat("GoldSniperSpike %s : amplitude %.2f (ATR %.2f)",
                                _Symbol, range, atr);
      if(InpAlertPopup) Alert(msg);
      if(InpAlertSound) PlaySound(InpSoundFile);
     }

   return rates_total;
  }
//+------------------------------------------------------------------+
