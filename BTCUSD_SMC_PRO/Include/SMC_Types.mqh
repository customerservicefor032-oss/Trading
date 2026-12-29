//+------------------------------------------------------------------+
//|                                                    SMC_Types.mqh |
//|      BTCUSD_SMC_PRO - types partages entre les modules           |
//|      Aucune logique de marche ici : uniquement des donnees.      |
//+------------------------------------------------------------------+
#ifndef __SMC_TYPES_MQH__
#define __SMC_TYPES_MQH__

#define SMC_MAX_SWING   96
#define SMC_MAX_ZONE    32

//--- point de swing confirme
struct SMC_SwingPoint
  {
   int      bar;          // index de la barre du pivot (0 = courante)
   datetime time;         // heure du pivot
   double   price;        // prix du pivot
   bool     isHigh;       // true = swing high
  };

//--- ensemble des swings d'un timeframe
struct SMC_SwingSet
  {
   SMC_SwingPoint highs[SMC_MAX_SWING];
   SMC_SwingPoint lows[SMC_MAX_SWING];
   int            nHighs;
   int            nLows;
   bool           hh;     // higher high
   bool           hl;     // higher low
   bool           lh;     // lower high
   bool           ll;     // lower low
   int            structure;   // +1 haussier, -1 baissier, 0 indetermine
  };

//--- zone SMC (Order Block ou Fair Value Gap)
struct SMC_Zone
  {
   double top;            // borne haute
   double bot;            // borne basse
   int    bar;            // barre de creation
   bool   valid;          // zone encore utilisable
   bool   fresh;          // jamais touchee depuis sa creation
   bool   mitigated;      // traversee par une cloture
   double fill;           // FVG : taux de remplissage 0..1
  };

//--- etat d'une cassure de structure
struct SMC_Break
  {
   int    dir;            // +1 haussier, -1 baissier, 0 aucune
   int    kind;           // 1 = BOS, 2 = CHOCH
   int    bar;            // barre de confirmation
   double level;          // niveau casse
   bool   consumed;       // deja utilisee pour un signal
  };

//--- etat des filtres techniques
struct SMC_Filters
  {
   bool   ema50Above200;  // EMA50 > EMA200 sur H1
   bool   ema50Slope;     // pente de l'EMA50 dans le sens du biais
   bool   rsiM15Ok;
   bool   rsiM5Ok;
   bool   momentumOk;
   double ema50;
   double ema200;
   double rsiM15;
   double rsiM5;
   int    bias;           // +1 haussier, -1 baissier, 0 neutre
   bool   dataOk;         // toutes les lectures H1 / RSI ont abouti
  };

//--- position du panneau a l'ecran
enum ENUM_SMC_CORNER
  {
   SMC_TOP_LEFT     = 0,   // En haut a gauche
   SMC_TOP_RIGHT    = 1,   // En haut a droite
   SMC_BOTTOM_LEFT  = 2,   // En bas a gauche
   SMC_BOTTOM_RIGHT = 3    // En bas a droite
  };

//--- regles d'application, regroupees pour eviter les longues signatures
struct SMC_Rules
  {
   int    maxBreakBars;   // fraicheur maximale de la cassure
   double maxFvgFill;     // remplissage maximal tolere du FVG
   double buffer;         // marge sous ou sur l'Order Block
   double tp1R;           // objectif 1 en R
   double tp2R;           // objectif 2 en R
   double zoneTol;        // tolerance d'entree autour de la zone
   bool   requireMid;     // cloture au-dela du milieu de zone exigee
   bool   requireOverlap; // le FVG doit recouvrir l'Order Block
  };

//--- resultat detaille par condition
struct SMC_Conditions
  {
   bool   c1_trend;       // tendance H1
   bool   c2_ema;         // EMA50 > EMA200
   bool   c3_bos;         // BOS M15
   bool   c4_ob;          // Order Block valide
   bool   c5_fvg;         // Fair Value Gap valide
   bool   c6_sweep;       // Liquidity Sweep
   bool   c7_rsiM15;      // RSI M15
   bool   c8_rsiM5;       // RSI M5
   bool   c9_candle;      // bougie M5 cloturee confirmante
   double entry;
   double sl;
   double tp1;
   double tp2;
   double rr;
  };

//+------------------------------------------------------------------+
//| Coordonnees en pixels d'un panneau selon le coin choisi          |
//| Les objets restent ancres en haut a gauche : on calcule X et Y.  |
//+------------------------------------------------------------------+
void SMC_CornerXY(const int corner, const int w, const int h, int &x, int &y)
  {
   int cw = (int)ChartGetInteger(0, CHART_WIDTH_IN_PIXELS);
   int ch = (int)ChartGetInteger(0, CHART_HEIGHT_IN_PIXELS);
   if(cw < w + 40) cw = w + 40;
   if(ch < h + 40) ch = h + 40;

   if(corner == SMC_TOP_RIGHT || corner == SMC_BOTTOM_RIGHT) x = cw - w - 20;
   else                                                       x = 20;

   if(corner == SMC_BOTTOM_LEFT || corner == SMC_BOTTOM_RIGHT) y = ch - h - 20;
   else                                                        y = 30;

   if(x < 0) x = 0;
   if(y < 0) y = 0;
  }

//+------------------------------------------------------------------+
//| Remet une zone a zero                                            |
//+------------------------------------------------------------------+
void SMC_ZoneReset(SMC_Zone &z)
  {
   z.top = 0.0;
   z.bot = 0.0;
   z.bar = -1;
   z.valid = false;
   z.fresh = false;
   z.mitigated = false;
   z.fill = 0.0;
  }

//+------------------------------------------------------------------+
//| Remet une cassure a zero                                         |
//+------------------------------------------------------------------+
void SMC_BreakReset(SMC_Break &b)
  {
   b.dir = 0;
   b.kind = 0;
   b.bar = -1;
   b.level = 0.0;
   b.consumed = false;
  }

//+------------------------------------------------------------------+
//| Remet le jeu de conditions a zero                                |
//+------------------------------------------------------------------+
void SMC_ConditionsReset(SMC_Conditions &c)
  {
   c.c1_trend = false;
   c.c2_ema = false;
   c.c3_bos = false;
   c.c4_ob = false;
   c.c5_fvg = false;
   c.c6_sweep = false;
   c.c7_rsiM15 = false;
   c.c8_rsiM5 = false;
   c.c9_candle = false;
   c.entry = 0.0;
   c.sl = 0.0;
   c.tp1 = 0.0;
   c.tp2 = 0.0;
   c.rr = 0.0;
  }

//+------------------------------------------------------------------+
//| Toutes les conditions sont-elles reunies ?                       |
//| Aucune compensation par un score : tout est obligatoire.         |
//+------------------------------------------------------------------+
bool SMC_ConditionsAll(const SMC_Conditions &c)
  {
   if(!c.c1_trend)  return false;
   if(!c.c2_ema)    return false;
   if(!c.c3_bos)    return false;
   if(!c.c4_ob)     return false;
   if(!c.c5_fvg)    return false;
   if(!c.c6_sweep)  return false;
   if(!c.c7_rsiM15) return false;
   if(!c.c8_rsiM5)  return false;
   if(!c.c9_candle) return false;
   return true;
  }

//+------------------------------------------------------------------+
//| Nombre de conditions validees (diagnostic uniquement)            |
//+------------------------------------------------------------------+
int SMC_ConditionsCount(const SMC_Conditions &c)
  {
   int n = 0;
   if(c.c1_trend)  n++;
   if(c.c2_ema)    n++;
   if(c.c3_bos)    n++;
   if(c.c4_ob)     n++;
   if(c.c5_fvg)    n++;
   if(c.c6_sweep)  n++;
   if(c.c7_rsiM15) n++;
   if(c.c8_rsiM5)  n++;
   if(c.c9_candle) n++;
   return n;
  }

#endif // __SMC_TYPES_MQH__
//+------------------------------------------------------------------+
