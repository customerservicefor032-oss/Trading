//+------------------------------------------------------------------+
//|                                                    SMC_Panel.mqh |
//|      Panneau graphique : etat des conditions et niveaux.         |
//|      Aucune logique de decision ici, uniquement de l'affichage.  |
//+------------------------------------------------------------------+
#ifndef __SMC_PANEL_MQH__
#define __SMC_PANEL_MQH__

#include "SMC_Types.mqh"
#include "SMC_Filters.mqh"
#include "SMC_Signal.mqh"

#define SMC_PANEL_PREFIX "SMC_"

//--- couleurs du panneau
#define SMC_C_BG      C'17,27,45'
#define SMC_C_BORDER  C'56,88,134'
#define SMC_C_OK      C'70,200,110'
#define SMC_C_NO      C'220,80,80'
#define SMC_C_TXT     C'150,166,188'
#define SMC_C_TITLE   clrWhite
#define SMC_C_WARN    C'255,170,60'

//+------------------------------------------------------------------+
//| Etiquette du panneau                                             |
//+------------------------------------------------------------------+
void SMC_Label(const string name, const int x, const int y, const string text,
               const color clr, const int size)
  {
   string obj = SMC_PANEL_PREFIX + name;
   if(ObjectFind(0, obj) < 0)
     {
      ObjectCreate(0, obj, OBJ_LABEL, 0, 0, 0);
      ObjectSetInteger(0, obj, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, obj, OBJPROP_ANCHOR, ANCHOR_LEFT_UPPER);
      ObjectSetInteger(0, obj, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, obj, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, obj, OBJPROP_BACK, false);
      ObjectSetString(0, obj, OBJPROP_FONT, "Segoe UI");
      ObjectSetInteger(0, obj, OBJPROP_FONTSIZE, size);
     }
   ObjectSetInteger(0, obj, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, obj, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, obj, OBJPROP_COLOR, clr);
   ObjectSetString(0, obj, OBJPROP_TEXT, text);
  }

//+------------------------------------------------------------------+
//| Fond du panneau                                                  |
//+------------------------------------------------------------------+
void SMC_Background(const string name, const int x, const int y,
                    const int w, const int h)
  {
   string obj = SMC_PANEL_PREFIX + name;
   if(ObjectFind(0, obj) < 0)
     {
      ObjectCreate(0, obj, OBJ_RECTANGLE_LABEL, 0, 0, 0);
      ObjectSetInteger(0, obj, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, obj, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, obj, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, obj, OBJPROP_BACK, false);
      ObjectSetInteger(0, obj, OBJPROP_BORDER_TYPE, BORDER_FLAT);
     }
   ObjectSetInteger(0, obj, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, obj, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, obj, OBJPROP_XSIZE, (long)w);
   ObjectSetInteger(0, obj, OBJPROP_YSIZE, (long)h);
   ObjectSetInteger(0, obj, OBJPROP_BGCOLOR, SMC_C_BG);
   ObjectSetInteger(0, obj, OBJPROP_COLOR, SMC_C_BORDER);
  }

//+------------------------------------------------------------------+
//| Ligne "libelle + etat" avec couleur OK / NO                      |
//+------------------------------------------------------------------+
#define SMC_ST_OK    1
#define SMC_ST_NO    0
#define SMC_ST_NA   -1

// Etat d'une ligne : OK, NO, ou inconnu faute de donnees H1 / RSI.
int SMC_RowState(const bool dataOk, const bool ok)
  {
   if(!dataOk) return SMC_ST_NA;
   return ok ? SMC_ST_OK : SMC_ST_NO;
  }

void SMC_Row(const string key, const int x, const int y,
             const string label, const int state, const string detail)
  {
   SMC_Label(key + "_L", x, y, label, SMC_C_TXT, 8);

   string text = "NO";
   color  clr  = SMC_C_NO;
   if(state == SMC_ST_OK)      { text = "OK"; clr = SMC_C_OK; }
   else if(state == SMC_ST_NA) { text = "--"; clr = SMC_C_TXT; }

   SMC_Label(key + "_V", x + 130, y, text, clr, 8);
   if(detail != "")
      SMC_Label(key + "_D", x + 165, y, detail, SMC_C_TXT, 8);
  }

//+------------------------------------------------------------------+
//| Dessine le panneau complet                                       |
//+------------------------------------------------------------------+
void SMC_PanelDraw(const bool show,
                   const int corner,
                   const int maxSpreadPts,
                   const string symbol, const string tf,
                   const SMC_Filters &f,
                   const SMC_Break &brk,
                   const SMC_Zone &ob, const SMC_Zone &fvg,
                   const bool sweepOk, const bool candleOk,
                   const SMC_Conditions &cond,
                   const string reason)
  {
   if(!show)
     {
      ObjectsDeleteAll(0, SMC_PANEL_PREFIX);
      return;
     }

   const int W = 380;
   const int H = 420;
   int X = 0, Y = 0;
   SMC_CornerXY(corner, W, H, X, Y);
   const int LX = X + 14;
   int y = Y + 14;

   SMC_Background("BG", X, Y, W, H);

   SMC_Label("T", LX, y, "BTCUSD SMC PRO", SMC_C_TITLE, 10);
   SMC_Label("TF", X + W - 96, y, symbol + " " + tf, SMC_C_TXT, 8);
   y += 22;

   SMC_Label("SEP1", LX, y, "----------------------------------------", SMC_C_BORDER, 7);
   y += 16;

   string trendD = "DONNEES H1 NON CHARGEES";
   if(f.dataOk) trendD = (f.bias != 0) ? SMC_BiasText(f.bias) : "BIAIS NEUTRE";
   SMC_Row("R1", LX, y, "Tendance H1",
           f.dataOk ? (f.bias != 0 ? SMC_ST_OK : SMC_ST_NO) : SMC_ST_NA,
           trendD); y += 18;
   SMC_Row("R2", LX, y, "EMA 50 / 200", SMC_RowState(f.dataOk, cond.c2_ema),
           StringFormat("%.2f / %.2f", f.ema50, f.ema200)); y += 18;
   SMC_Row("R3", LX, y, "RSI M15", SMC_RowState(f.dataOk, cond.c7_rsiM15),
           StringFormat("%.1f", f.rsiM15)); y += 18;
   SMC_Row("R4", LX, y, "RSI M5", SMC_RowState(f.dataOk, cond.c8_rsiM5),
           StringFormat("%.1f", f.rsiM5)); y += 18;
   SMC_Row("R5", LX, y, "BOS / CHOCH", SMC_RowState(f.dataOk, cond.c3_bos),
           SMC_BreakText(brk)); y += 18;

   string obTxt = ob.valid ? StringFormat("%.2f - %.2f", ob.bot, ob.top) : "aucun";
   SMC_Row("R6", LX, y, "Order Block", SMC_RowState(f.dataOk, cond.c4_ob), obTxt); y += 18;

   string fvgTxt = fvg.valid ? StringFormat("%.2f - %.2f  %.0f%%", fvg.bot, fvg.top, fvg.fill * 100.0)
                             : "aucun";
   SMC_Row("R7", LX, y, "FVG", SMC_RowState(f.dataOk, cond.c5_fvg), fvgTxt); y += 18;

   SMC_Row("R8", LX, y, "Liquidity Sweep", SMC_RowState(f.dataOk, cond.c6_sweep),
           sweepOk ? "balaye" : "aucun"); y += 18;
   SMC_Row("R9", LX, y, "Bougie M5", SMC_RowState(f.dataOk, candleOk),
           candleOk ? "confirmee" : "non confirmee"); y += 18;

   long spreadPts = SymbolInfoInteger(_Symbol, SYMBOL_SPREAD);
   bool spreadOk = (maxSpreadPts <= 0 || spreadPts <= maxSpreadPts);
   SMC_Row("R11", LX, y, "Spread", SMC_RowState(true, spreadOk),
           StringFormat("%d pts", (int)spreadPts)); y += 20;

   SMC_Label("SEP2", LX, y, "----------------------------------------", SMC_C_BORDER, 7);
   y += 18;

   if(cond.entry > 0.0)
     {
      SMC_Label("E", LX, y, "Entree", SMC_C_TXT, 8);
      SMC_Label("EV", LX + 130, y, StringFormat("%.2f", cond.entry), SMC_C_TITLE, 8); y += 17;
      SMC_Label("S", LX, y, "Stop structurel", SMC_C_TXT, 8);
      SMC_Label("SV", LX + 130, y, StringFormat("%.2f", cond.sl), SMC_C_NO, 8); y += 17;
      SMC_Label("P1", LX, y, "TP1 (1R)", SMC_C_TXT, 8);
      SMC_Label("P1V", LX + 130, y, StringFormat("%.2f", cond.tp1), SMC_C_OK, 8); y += 17;
      SMC_Label("P2", LX, y, "TP2 (2R)", SMC_C_TXT, 8);
      SMC_Label("P2V", LX + 130, y, StringFormat("%.2f", cond.tp2), SMC_C_OK, 8); y += 17;
      SMC_Label("RR", LX, y, "Risque / rendement", SMC_C_TXT, 8);
      SMC_Label("RRV", LX + 130, y, StringFormat("1 : %.2f", cond.rr), SMC_C_TITLE, 8); y += 17;
     }
   else
     {
      SMC_Label("NOLVL", LX, y, "Aucun niveau : conditions incompletes", SMC_C_TXT, 8);
      y += 17;
     }

   y += 6;
   string st = "EN ATTENTE";
   color  sc = SMC_C_WARN;
   if(!f.dataOk)                    { st = "DONNEES H1 NON CHARGEES"; }
   else if(SMC_ConditionsAll(cond)) { st = "SIGNAL PRET"; sc = SMC_C_OK; }
   SMC_Label("STATE", LX, y, st, sc, 9);
   y += 18;

   if(reason != "")
      SMC_Label("REASON", LX, y, reason, SMC_C_WARN, 8);
   else
      SMC_Label("REASON", LX, y, "Toutes les conditions sont reunies", SMC_C_OK, 8);
  }

//+------------------------------------------------------------------+
//| Efface tous les objets du panneau                                |
//+------------------------------------------------------------------+
void SMC_PanelClear()
  {
   ObjectsDeleteAll(0, SMC_PANEL_PREFIX);
  }

#endif // __SMC_PANEL_MQH__
//+------------------------------------------------------------------+
