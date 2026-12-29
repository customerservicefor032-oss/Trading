//+------------------------------------------------------------------+
//|                                              Scalp_XAU_BTC_EA.mq5 |
//|                                                                   |
//|  EA de scalping M1 pour XAUUSD et BTCUSD.                        |
//|                                                                   |
//|  Regles tenues par ce code :                                      |
//|   - une seule position par symbole, jamais deux                   |
//|   - SL obligatoire sur chaque ordre, TP fixe                      |
//|   - aucune martingale, aucun ajout a la perte, aucun hedging      |
//|   - progression du lot seulement apres des gains, desactivee      |
//|     par defaut                                                     |
//|   - la duree d'un trade ne ferme jamais rien : sortie uniquement   |
//|     par TP, SL, break-even, trailing ou limite de risque           |
//|   - signal evalue uniquement sur bougie M1 cloturee               |
//|                                                                   |
//|  Ce programme ne garantit aucun profit. Un compte Cent reste un   |
//|  compte a risque. Tester en demo avant tout compte reel.          |
//+------------------------------------------------------------------+
#property copyright "Scalp_XAU_BTC_EA"
#property version   "1.00"
#property description "Scalping M1 EMA/RSI/ATR sur XAUUSD et BTCUSD"
#property description "Une position par symbole, SL obligatoire, TP fixe, break-even, trailing"
#property description "Aucune promesse de profit - tester en demo"

#include <Trade\Trade.mqh>

//+------------------------------------------------------------------+
//| Mode de compte demande par l'utilisateur                          |
//+------------------------------------------------------------------+
enum ENUM_ACC_MODE
  {
   ACC_AUTO     = 0,  // Automatique (detection puis controle)
   ACC_STANDARD = 1,  // Standard
   ACC_CENT     = 2   // Cent
  };

//+------------------------------------------------------------------+
//| Parametres                                                        |
//+------------------------------------------------------------------+
input group "=== General ==="
input long             InpMagic              = 20261226;  // Magic Number (unique par EA)
input string           InpComment            = "ScalpXAU";// Commentaire des ordres (31 car. max)
input ENUM_TIMEFRAMES  InpTimeframe          = PERIOD_M1;// Timeframe de travail
input bool             InpUseTradingHours    = false;     // Activer les heures de trading
input int              InpStartHour          = 8;         // Heure de debut (heure du serveur)
input int              InpEndHour            = 22;        // Heure de fin (heure du serveur)
input ENUM_ACC_MODE    InpAccountMode        = ACC_AUTO;  // Mode de compte
input bool             InpVerbose            = false;     // Journal detaille des filtres refuses

input group "=== Indicateurs ==="
input int              InpEmaFastPeriod      = 9;         // EMA rapide (periode)
input int              InpEmaSlowPeriod      = 21;        // EMA lente (periode)
input int              InpRsiPeriod          = 14;        // Periode RSI
input double           InpRsiBuyMin          = 50.0;      // RSI BUY - niveau bas
input double           InpRsiBuyMax          = 70.0;      // RSI BUY - niveau haut
input double           InpRsiSellMin         = 30.0;      // RSI SELL - niveau bas
input double           InpRsiSellMax         = 50.0;      // RSI SELL - niveau haut
input int              InpAtrPeriod          = 14;        // Periode ATR
input int              InpAtrMinPoints       = 12;        // ATR minimum en points (0 = desactive)

input group "=== Trade ==="
input double           InpFixedLot           = 0.01;      // Lot fixe
input bool             InpUseRiskPercent     = false;     // Utiliser le risque en pourcentage
input double           InpRiskPercent        = 0.5;       // Pourcentage de risque par trade
input int              InpSlPoints           = 250;       // SL en points
input int              InpTpPoints           = 350;       // TP en points
input int              InpSlippagePoints     = 30;        // Deviation max autorisee (points)
input double           InpMaxRiskUsd         = 5.0;       // Risque maximum par trade (USD)
input double           InpMaxMarginUsage     = 0.5;       // Part maximale de la marge libre utilisee

input group "=== Break-even ==="
input bool             InpUseBreakEven       = true;      // Activer le break-even
input int              InpBreakEvenPoints    = 180;       // Profit en points avant break-even

input group "=== Trailing stop ==="
input bool             InpUseTrailing        = false;     // Activer le trailing stop
input int              InpTrailingStartPoints= 220;       // Trailing - activation en points
input int              InpTrailingDistPoints = 120;       // Trailing - distance en points

input group "=== Information sur la duree ==="
input bool             InpUseTimeStop        = true;      // Afficher l'alerte de duree (aucune fermeture)
input int              InpLongTradeMinutes   = 3;         // Seuil de l'alerte "trade plus long que prevu" (minutes)

input group "=== Progression du lot ==="
input bool             InpUseLotProgression  = false;     // Activer la progression (desactivee = lot de base)
input int              InpWinsLevel1         = 5;         // Gains consecutifs avant niveau 1
input int              InpWinsLevel2         = 10;        // Gains consecutifs avant niveau 2
input double           InpLotLevel1          = 0.02;      // Lot du niveau 1
input double           InpLotLevel2          = 0.03;      // Lot du niveau 2
input double           InpMaxLot             = 0.10;      // Lot maximum autorise
input bool             InpResetAfterLoss     = true;      // Revenir au lot de base apres une perte

input group "=== Filtres et limites ==="
input int              InpMaxSpreadPoints    = 35;        // Spread maximum en points
input int              InpMaxTradesPerDay    = 20;        // Nombre maximum de trades par jour
input double           InpMaxDailyLossUsd    = 10.0;      // Perte journaliere maximale (USD)

//+------------------------------------------------------------------+
//| Etat interne                                                      |
//+------------------------------------------------------------------+
CTrade   trade;

int      hEmaFast   = INVALID_HANDLE;
int      hEmaSlow   = INVALID_HANDLE;
int      hRsi       = INVALID_HANDLE;
int      hAtr       = INVALID_HANDLE;

datetime g_lastBarTime      = 0;      // heure de la derniere bougie traitee
bool     g_initOk           = false;  // initialisation valide
bool     g_tradingAllowed   = false;  // autorisation generale de trader
string   g_blockReason      = "";     // raison du blocage

bool     g_isCent           = false;  // compte Cent detecte ou choisi
bool     g_modeKnown        = true;   // detection du mode fiable
double   g_unitsPerUsd      = 1.0;    // 100 sur compte Cent, 1 sinon

ulong    g_posTicket        = 0;      // position suivie
bool     g_beDone           = false;  // break-even deja pose
bool     g_trailDone        = false;  // premiere pose du trailing loggee
bool     g_longAlert        = false;  // alerte de duree deja emise

datetime g_resetWinsFrom    = 0;      // remise a zero manuelle des gains consecutifs
int      g_lastTradesLogDay = -1;     // jour du dernier message "maximum de trades"
int      g_lastBlockDay     = -1;     // jour du dernier message de blocage
datetime g_lastLossCheck    = 0;      // dernier controle de la perte journaliere

//+------------------------------------------------------------------+
//| Prototypes (aucune dependance a l'ordre de declaration)          |
//+------------------------------------------------------------------+
void   SyncPositionState();
void   ManageBreakEven();
void   ManageTrailing();
void   ManageTradeSafety();
void   EvaluateSignal();
bool   IsNewBar();
bool   HasOpenPosition(ulong &ticket);
int    GetSpreadPoints();
bool   IsSpreadValid();
bool   IsATRValid(double atrValue);
bool   IsTradingTime();
bool   IsDailyLossReached();
bool   IsMaxTradesReached();
int    CountTodayTrades();
int    CountConsecutiveWins();
void   ResetLotProgression();
double GetCurrentLot(double slDistance);
void   DetectAccountMode();
bool   IsCentAccount(string &evidence);
bool   OpenBuy(double lot, double slDistance);
bool   OpenSell(double lot, double slDistance);
void   CloseAllIfRiskLimit(string reason);
double NormalizePrice(double price);
double NormalizeLot(double lot);
void   PrintTradeResult(ulong positionId);
double TodayRealizedProfit();
double FloatingProfit();
double DailyLossLimit();
double LossPerLot(double slDistancePrice);
double TickValueLoss();
double StopsLevelPrice();
double EffectiveSlDistance();
double EffectiveTpDistance();
bool   IsLotAllowedByMargin(double lot, double price, ENUM_ORDER_TYPE type);
datetime DayStart();
int    LotDigits(double step);
string OrderComment(string direction);
void   LogOncePerDay(int &lastDay, string message);

//+------------------------------------------------------------------+
//| Initialisation                                                    |
//+------------------------------------------------------------------+
int OnInit()
  {
   g_initOk         = false;
   g_tradingAllowed = false;
   g_blockReason    = "";

   trade.SetExpertMagicNumber((ulong)InpMagic);
   trade.SetDeviationInPoints((ulong)MathMax(1, InpSlippagePoints));
   trade.SetTypeFillingBySymbol(_Symbol);

   Print("=== Scalp_XAU_BTC_EA v1.00 ===");
   Print("Symbole : ", _Symbol, " | Digits : ", _Digits, " | Point : ", DoubleToString(_Point, 8));
   Print("Serveur : ", AccountInfoString(ACCOUNT_SERVER), " | Societe : ", AccountInfoString(ACCOUNT_COMPANY));

   //--- mode de compte
   DetectAccountMode();
   if(!g_modeKnown)
     {
      Print("ATTENTION : detection du compte incertaine. Choisissez Standard ou Cent dans les parametres.");
      Print("          L'EA ne prendra aucun ordre tant que le mode n'est pas fixe.");
     }
   else
     {
      //--- trace des unites : verifie la conversion dans le journal
      Print("Unites par USD : ", DoubleToString(g_unitsPerUsd, 0),
            " | perte journaliere comparee : ", DoubleToString(DailyLossLimit(), 2), " unites",
            " | risque max compare : ", DoubleToString(InpMaxRiskUsd * g_unitsPerUsd, 2), " unites",
            " (InpMaxRiskUsd ", DoubleToString(InpMaxRiskUsd, 2), " USD)");
     }

   //--- coherence des parametres
   if(InpEmaFastPeriod >= InpEmaSlowPeriod)
     {
      Print("ERREUR : l'EMA rapide doit etre plus courte que l'EMA lente.");
      return INIT_PARAMETERS_INCORRECT;
     }
   if(InpRsiBuyMin > InpRsiBuyMax || InpRsiSellMin > InpRsiSellMax)
     {
      Print("ERREUR : bornes RSI incoherentes.");
      return INIT_PARAMETERS_INCORRECT;
     }
   if(InpSlPoints <= 0 || InpTpPoints <= 0)
     {
      Print("ERREUR : SL et TP doivent etre strictement positifs (SL obligatoire).");
      return INIT_PARAMETERS_INCORRECT;
     }
   if(InpUseTradingHours && (InpStartHour < 0 || InpStartHour > 23 || InpEndHour < 0 || InpEndHour > 23))
     {
      Print("ERREUR : heures de trading hors de 0..23.");
      return INIT_PARAMETERS_INCORRECT;
     }
   if(InpUseLotProgression && !InpResetAfterLoss)
     {
      Print("ATTENTION : la remise au lot de base apres une perte est une regle de securite.");
      Print("            Le parametre InpResetAfterLoss est ignore : apres une perte, le lot de base revient toujours.");
     }
   if(InpUseLotProgression)
     {
      if(InpWinsLevel1 <= 0 || InpWinsLevel2 <= InpWinsLevel1)
        {
         Print("ERREUR : niveaux de progression incoherents (niveau 2 doit suivre le niveau 1).");
         return INIT_PARAMETERS_INCORRECT;
        }
      if(InpLotLevel1 <= 0 || InpLotLevel2 <= 0 || InpMaxLot <= 0)
        {
         Print("ERREUR : lots de progression invalides.");
         return INIT_PARAMETERS_INCORRECT;
        }
      if(InpLotLevel2 < InpLotLevel1)
        {
         Print("ATTENTION : le lot du niveau 2 est plus petit que celui du niveau 1.");
        }
      if(InpMaxLot > SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX))
        {
         Print("ATTENTION : lot maximum demande superieur au maximum du courtier, il sera plafonne.");
        }
     }

   //--- indicateurs
   hEmaFast = iMA(_Symbol, InpTimeframe, InpEmaFastPeriod, 0, MODE_EMA, PRICE_CLOSE);
   hEmaSlow = iMA(_Symbol, InpTimeframe, InpEmaSlowPeriod, 0, MODE_EMA, PRICE_CLOSE);
   hRsi     = iRSI(_Symbol, InpTimeframe, InpRsiPeriod, PRICE_CLOSE);
   hAtr     = iATR(_Symbol, InpTimeframe, InpAtrPeriod);
   if(hEmaFast == INVALID_HANDLE || hEmaSlow == INVALID_HANDLE || hRsi == INVALID_HANDLE || hAtr == INVALID_HANDLE)
     {
      Print("ERREUR : impossible de creer un indicateur.");
      return INIT_FAILED;
     }

   //--- specifications du symbole
   double vmin  = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double vmax  = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double vstep = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   double tickSize  = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   double tickValue = TickValueLoss();
   Print("Volume : min ", DoubleToString(vmin, 2), " max ", DoubleToString(vmax, 2),
         " pas ", DoubleToString(vstep, 2));
   Print("Tick : taille ", DoubleToString(tickSize, 8), " valeur ", DoubleToString(tickValue, 5));
   Print("Niveau de stops du courtier : ", (int)SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL), " points");

   if(vmin <= 0 || vstep <= 0 || tickSize <= 0 || tickValue <= 0)
     {
      Print("ERREUR : specifications du symbole inexploitables (volume, tick ou valeur de tick).");
      return INIT_FAILED;
     }

   //--- SL et TP face au niveau de stops du courtier
   double minStopDist = StopsLevelPrice();
   double slDist      = InpSlPoints * _Point;
   double tpDist      = InpTpPoints * _Point;
   if(slDist < minStopDist)
     {
      Print("ATTENTION : SL demande (", InpSlPoints, " points) plus court que le minimum du courtier (",
            (int)SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL), " points). Il sera elargi a l'execution.");
     }
   if(tpDist < minStopDist)
     {
      Print("ATTENTION : TP demande plus court que le minimum du courtier. Il sera elargi a l'execution.");
     }

   //--- verification du risque minimal possible
   double effectiveSl = MathMax(slDist, minStopDist);
   double lossMinLot  = LossPerLot(effectiveSl) * vmin;
   double maxRisk     = InpMaxRiskUsd * g_unitsPerUsd;
   Print("Risque estime au lot minimum (", DoubleToString(vmin, 2), ") : ",
         DoubleToString(lossMinLot, 2), " unites de compte pour un SL de ",
         DoubleToString(effectiveSl, _Digits), " prix.");
   if(lossMinLot > maxRisk)
     {
      Print("ERREUR : meme au lot minimum, le risque depasse le plafond demande (",
            DoubleToString(InpMaxRiskUsd, 2), " USD). Augmentez le plafond ou reduisez le SL.");
      g_blockReason = "risque minimum superieur au plafond";
     }

   //--- autorisations du terminal
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED))
     {
      Print("ATTENTION : le trading automatique est desactive dans le terminal.");
      g_blockReason = "trading automatique du terminal desactive";
     }
   if(!AccountInfoInteger(ACCOUNT_TRADE_ALLOWED))
     {
      Print("ATTENTION : le compte n'autorise pas le trading (compte investisseur ou lecture seule).");
      g_blockReason = "compte en lecture seule";
     }
   if(!AccountInfoInteger(ACCOUNT_TRADE_EXPERT))
     {
      Print("ATTENTION : le serveur n'autorise pas les experts a trader ce compte.");
      g_blockReason = "experts interdits sur ce compte";
     }

   if(Period() != InpTimeframe)
     {
      Print("NOTE : l'EA travaille sur ", EnumToString(InpTimeframe),
            " meme si le graphique est en ", EnumToString(Period()));
     }
   if(InpTimeframe != PERIOD_M1)
     {
      Print("ATTENTION : cet EA est concu pour le M1. En ", EnumToString(InpTimeframe),
            " les distances de scalping et le rythme des signaux changent completement.");
     }

   g_lastBarTime = iTime(_Symbol, InpTimeframe, 0);
   g_initOk      = true;
   g_tradingAllowed = (g_blockReason == "" && g_modeKnown);

   if(g_tradingAllowed)
      Print("Pret. Trading autorise. Perte journaliere max ", DoubleToString(InpMaxDailyLossUsd, 2),
            " USD, ", InpMaxTradesPerDay, " trades par jour maximum.");
   else
      Print("Trading BLOQUE : ", g_blockReason);

   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
//| Fermeture                                                        |
//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   if(hEmaFast != INVALID_HANDLE) IndicatorRelease(hEmaFast);
   if(hEmaSlow != INVALID_HANDLE) IndicatorRelease(hEmaSlow);
   if(hRsi     != INVALID_HANDLE) IndicatorRelease(hRsi);
   if(hAtr     != INVALID_HANDLE) IndicatorRelease(hAtr);

   Print("Arret de l'EA (raison ", reason, "). Aucun ordre en attente n'a ete laisse par cet EA.");
  }

//+------------------------------------------------------------------+
//| Boucle principale                                                |
//+------------------------------------------------------------------+
void OnTick()
  {
   if(!g_initOk)
      return;

   SyncPositionState();

   ManageBreakEven();
   ManageTrailing();
   ManageTradeSafety();

   //--- la limite de perte est verifiee au plus une fois par seconde :
   //    HistorySelect a chaque tick ralentirait fortement le testeur
   if(TimeCurrent() != g_lastLossCheck)
     {
      g_lastLossCheck = TimeCurrent();
      if(g_modeKnown && IsDailyLossReached())   // jamais de fermeture sur des unites non verifiees
        {
         CloseAllIfRiskLimit("perte journaliere atteinte");
         return;
        }
     }

   if(!g_tradingAllowed)
      return;

   if(!IsNewBar())
      return;

   if(IsMaxTradesReached())
     {
      LogOncePerDay(g_lastTradesLogDay, "Limite journaliere atteinte : " +
                    IntegerToString(InpMaxTradesPerDay) + " trades deja pris aujourd'hui.");
      return;
     }

   EvaluateSignal();
  }

//+------------------------------------------------------------------+
//| Detection d'une nouvelle bougie cloturee                         |
//+------------------------------------------------------------------+
bool IsNewBar()
  {
   datetime current = iTime(_Symbol, InpTimeframe, 0);
   if(current == 0)
      return false;
   if(current == g_lastBarTime)
      return false;
   g_lastBarTime = current;
   return true;
  }

//+------------------------------------------------------------------+
//| Analyse de la bougie precedente et declenchement                 |
//+------------------------------------------------------------------+
void EvaluateSignal()
  {
   ulong ticket = 0;
   if(HasOpenPosition(ticket))
     {
      if(InpVerbose) Print("Refus : une position est deja ouverte sur ", _Symbol, " (#", ticket, ").");
      return;
     }

   if(!IsTradingTime())
     {
      if(InpVerbose) Print("Refus : hors heures de trading (", InpStartHour, "h - ", InpEndHour, "h serveur).");
      return;
     }

   if(!IsSpreadValid())
     {
      Print("Refus : spread ", GetSpreadPoints(), " points superieur a la limite de ", InpMaxSpreadPoints, ".");
      return;
     }

   double emaFast[];
   double emaSlow[];
   double rsi[];
   double atr[];
   ArraySetAsSeries(emaFast, true);
   ArraySetAsSeries(emaSlow, true);
   ArraySetAsSeries(rsi, true);
   ArraySetAsSeries(atr, true);

   if(CopyBuffer(hEmaFast, 0, 0, 3, emaFast) < 3 ||
      CopyBuffer(hEmaSlow, 0, 0, 3, emaSlow) < 3 ||
      CopyBuffer(hRsi, 0, 0, 3, rsi) < 3 ||
      CopyBuffer(hAtr, 0, 0, 3, atr) < 3)
     {
      Print("Refus : donnees d'indicateurs indisponibles.");
      return;
     }

   //--- bougie 1 = derniere bougie cloturee, aucune donnee de la bougie en cours
   double fast1 = emaFast[1];
   double slow1 = emaSlow[1];
   double rsi1  = rsi[1];
   double atr1  = atr[1];

   if(!IsATRValid(atr1))
     {
      if(InpVerbose) Print("Refus : ATR ", DoubleToString(atr1, _Digits), " inferieur au minimum demande.");
      return;
     }

   bool buySignal  = (fast1 > slow1) && (rsi1 >= InpRsiBuyMin)  && (rsi1 <= InpRsiBuyMax);
   bool sellSignal = (fast1 < slow1) && (rsi1 >= InpRsiSellMin) && (rsi1 <= InpRsiSellMax);

   if(buySignal && sellSignal)
     {
      if(InpVerbose) Print("Refus : conditions BUY et SELL simultanees, aucune decision.");
      return;
     }

   if(!buySignal && !sellSignal)
     {
      if(InpVerbose)
         Print("Refus : pas de signal (EMA ", DoubleToString(fast1, _Digits), " / ",
               DoubleToString(slow1, _Digits), ", RSI ", DoubleToString(rsi1, 1), ").");
      return;
     }

   double slDistance = EffectiveSlDistance();
   double lot        = GetCurrentLot(slDistance);
   if(lot <= 0)
     {
      Print("Refus : aucun lot ne respecte le risque maximum demande.");
      return;
     }

   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   if(bid <= 0 || ask <= 0)
     {
      Print("Refus : prix bid/ask indisponibles.");
      return;
     }

   if(buySignal)
     {
      Print("Signal BUY detecte : EMA ", DoubleToString(fast1, _Digits), " > ", DoubleToString(slow1, _Digits),
            ", RSI ", DoubleToString(rsi1, 1), ", ATR ", DoubleToString(atr1, _Digits),
            ", spread ", GetSpreadPoints(), " points.");
      if(!IsLotAllowedByMargin(lot, ask, ORDER_TYPE_BUY))
         return;
      OpenBuy(lot, slDistance);
     }
   else
     {
      Print("Signal SELL detecte : EMA ", DoubleToString(fast1, _Digits), " < ", DoubleToString(slow1, _Digits),
            ", RSI ", DoubleToString(rsi1, 1), ", ATR ", DoubleToString(atr1, _Digits),
            ", spread ", GetSpreadPoints(), " points.");
      if(!IsLotAllowedByMargin(lot, bid, ORDER_TYPE_SELL))
         return;
      OpenSell(lot, slDistance);
     }
  }

//+------------------------------------------------------------------+
//| Ouverture BUY                                                    |
//+------------------------------------------------------------------+
bool OpenBuy(double lot, double slDistance)
  {
   double ask    = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double sl     = NormalizePrice(ask - slDistance);
   double tp     = NormalizePrice(ask + EffectiveTpDistance());
   string  cmt   = OrderComment("BUY");

   //--- aucun ordre ne part sans SL et TP exploitables
   if(sl <= 0 || tp <= 0 || sl >= ask || tp <= ask)
     {
      Print("Refus d'ordre BUY : SL/TP invalides (SL ", DoubleToString(sl, _Digits),
            " TP ", DoubleToString(tp, _Digits), " ask ", DoubleToString(ask, _Digits),
            "). Aucun ordre envoye.");
      return false;
     }

   Print("Ordre envoye : BUY ", DoubleToString(lot, 2), " ", _Symbol,
         " SL ", DoubleToString(sl, _Digits), " TP ", DoubleToString(tp, _Digits));

   if(!trade.Buy(lot, _Symbol, 0.0, sl, tp, cmt))
     {
      Print("Echec de l'ordre BUY. Code ", trade.ResultRetcode(), " : ", trade.ResultRetcodeDescription(),
            " | volume ", DoubleToString(lot, 2));
      return false;
     }

   Print("Ordre BUY reussi. Ticket ", trade.ResultOrder(), " prix ", DoubleToString(trade.ResultPrice(), _Digits));
   g_posTicket = 0;
   g_beDone    = false;
   g_trailDone = false;
   g_longAlert = false;
   SyncPositionState();
   return true;
  }

//+------------------------------------------------------------------+
//| Ouverture SELL                                                   |
//+------------------------------------------------------------------+
bool OpenSell(double lot, double slDistance)
  {
   double bid    = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double sl     = NormalizePrice(bid + slDistance);
   double tp     = NormalizePrice(bid - EffectiveTpDistance());
   string  cmt   = OrderComment("SELL");

   //--- aucun ordre ne part sans SL et TP exploitables
   if(sl <= 0 || tp <= 0 || sl <= bid || tp >= bid)
     {
      Print("Refus d'ordre SELL : SL/TP invalides (SL ", DoubleToString(sl, _Digits),
            " TP ", DoubleToString(tp, _Digits), " bid ", DoubleToString(bid, _Digits),
            "). Aucun ordre envoye.");
      return false;
     }

   Print("Ordre envoye : SELL ", DoubleToString(lot, 2), " ", _Symbol,
         " SL ", DoubleToString(sl, _Digits), " TP ", DoubleToString(tp, _Digits));

   if(!trade.Sell(lot, _Symbol, 0.0, sl, tp, cmt))
     {
      Print("Echec de l'ordre SELL. Code ", trade.ResultRetcode(), " : ", trade.ResultRetcodeDescription(),
            " | volume ", DoubleToString(lot, 2));
      return false;
     }

   Print("Ordre SELL reussi. Ticket ", trade.ResultOrder(), " prix ", DoubleToString(trade.ResultPrice(), _Digits));
   g_posTicket = 0;
   g_beDone    = false;
   g_trailDone = false;
   g_longAlert = false;
   SyncPositionState();
   return true;
  }

//+------------------------------------------------------------------+
//| Break-even                                                       |
//+------------------------------------------------------------------+
void ManageBreakEven()
  {
   if(!InpUseBreakEven)
      return;

   ulong ticket = 0;
   if(!HasOpenPosition(ticket))
      return;
   if(ticket == g_posTicket && g_beDone)
      return;

   long   type  = PositionGetInteger(POSITION_TYPE);
   double entry = PositionGetDouble(POSITION_PRICE_OPEN);
   double sl    = PositionGetDouble(POSITION_SL);
   double tp    = PositionGetDouble(POSITION_TP);
   double bid   = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask   = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double dist  = InpBreakEvenPoints * _Point;
   double minD  = StopsLevelPrice();

   if(type == POSITION_TYPE_BUY)
     {
      if(bid - entry < dist)
         return;
      double newSl = NormalizePrice(entry);
      if(newSl <= sl)
         return;
      if(bid - newSl < minD)
         return;
      if(trade.PositionModify(ticket, newSl, tp))
        {
         g_posTicket = ticket;
         g_beDone    = true;
         Print("Break-even active sur #", ticket, " : SL place a l'entree ", DoubleToString(newSl, _Digits), ".");
        }
      else
         Print("Echec break-even. Code ", trade.ResultRetcode(), " : ", trade.ResultRetcodeDescription());
     }
   else
      if(type == POSITION_TYPE_SELL)
        {
         if(entry - ask < dist)
            return;
         double newSl = NormalizePrice(entry);
         if(newSl >= sl && sl > 0)
            return;
         if(newSl - ask < minD)
            return;
         if(trade.PositionModify(ticket, newSl, tp))
           {
            g_posTicket = ticket;
            g_beDone    = true;
            Print("Break-even active sur #", ticket, " : SL place a l'entree ", DoubleToString(newSl, _Digits), ".");
           }
         else
            Print("Echec break-even. Code ", trade.ResultRetcode(), " : ", trade.ResultRetcodeDescription());
        }
  }

//+------------------------------------------------------------------+
//| Trailing stop                                                    |
//+------------------------------------------------------------------+
void ManageTrailing()
  {
   if(!InpUseTrailing)
      return;

   ulong ticket = 0;
   if(!HasOpenPosition(ticket))
      return;

   long   type  = PositionGetInteger(POSITION_TYPE);
   double entry = PositionGetDouble(POSITION_PRICE_OPEN);
   double sl    = PositionGetDouble(POSITION_SL);
   double tp    = PositionGetDouble(POSITION_TP);
   double bid   = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask   = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double start = InpTrailingStartPoints * _Point;
   double dist  = InpTrailingDistPoints * _Point;
   double minD  = StopsLevelPrice();

   if(type == POSITION_TYPE_BUY)
     {
      if(bid - entry < start)
         return;
      double newSl = NormalizePrice(bid - dist);
      if(newSl <= sl)
         return;                       // le SL ne descend jamais
      if(newSl < entry)
         return;                       // jamais sous le prix d'entree
      if(bid - newSl < minD)
         return;
      if(trade.PositionModify(ticket, newSl, tp))
        {
         g_posTicket = ticket;
         if(!g_trailDone)
           {
            g_trailDone = true;
            Print("Trailing active sur #", ticket, " : SL ", DoubleToString(newSl, _Digits), ".");
           }
        }
      else
         Print("Echec trailing. Code ", trade.ResultRetcode(), " : ", trade.ResultRetcodeDescription());
     }
   else
      if(type == POSITION_TYPE_SELL)
        {
         if(entry - ask < start)
            return;
         double newSl = NormalizePrice(ask + dist);
         if(newSl >= sl && sl > 0)
            return;                    // le SL ne monte jamais
         if(newSl > entry)
            return;
         if(newSl - ask < minD)
            return;
         if(trade.PositionModify(ticket, newSl, tp))
           {
            g_posTicket = ticket;
            if(!g_trailDone)
              {
               g_trailDone = true;
               Print("Trailing active sur #", ticket, " : SL ", DoubleToString(newSl, _Digits), ".");
              }
           }
         else
            Print("Echec trailing. Code ", trade.ResultRetcode(), " : ", trade.ResultRetcodeDescription());
        }
  }

//+------------------------------------------------------------------+
//| Surveillance de la duree du trade                                |
//+------------------------------------------------------------------+
void ManageTradeSafety()
  {
   ulong ticket = 0;
   if(!HasOpenPosition(ticket))
      return;

   //--- La duree n'est jamais un motif de sortie. Une seule exception
   //    technique : si le prix a depasse le TP sans que l'ordre se soit
   //    execute (marche en gap, TP refuse par le courtier), on ferme au
   //    marche. C'est la condition TP qui declenche, pas le temps.
   long   type = PositionGetInteger(POSITION_TYPE);
   double tp   = PositionGetDouble(POSITION_TP);
   double bid  = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask  = SymbolInfoDouble(_Symbol, SYMBOL_ASK);

   if(tp > 0 && ((type == POSITION_TYPE_BUY && bid >= tp) || (type == POSITION_TYPE_SELL && ask <= tp)))
     {
      Print("TP atteint mais position encore ouverte (#", ticket, ") : fermeture au marche.");
      if(!trade.PositionClose(ticket))
         Print("Echec de la fermeture. Code ", trade.ResultRetcode(), " : ", trade.ResultRetcodeDescription());
      return;
     }

   //--- alerte informative uniquement, sans aucune action sur la position
   if(!InpUseTimeStop || InpLongTradeMinutes <= 0)
      return;
   if(g_longAlert)
      return;

   datetime opened = (datetime)PositionGetInteger(POSITION_TIME);
   int ageSeconds  = (int)(TimeCurrent() - opened);
   if(ageSeconds < InpLongTradeMinutes * 60)
      return;

   g_longAlert = true;
   Print("Trade plus long que prevu : #", ticket, " ouvert depuis ", ageSeconds / 60,
         " min. La position reste ouverte : seule une condition de sortie (TP, SL, ",
         "break-even, trailing, limite de risque) peut la fermer.");
  }

//+------------------------------------------------------------------+
//| Suivi de la position (ouverture / fermeture)                     |
//+------------------------------------------------------------------+
void SyncPositionState()
  {
   ulong ticket = 0;
   bool  has    = HasOpenPosition(ticket);

   if(has && ticket != g_posTicket)
     {
      g_posTicket = ticket;
      g_beDone    = false;
      g_trailDone = false;
      g_longAlert = false;
      Print("Position suivie #", ticket, " ", PositionGetString(POSITION_SYMBOL),
            " ", (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? "BUY" : "SELL"),
            " lots ", DoubleToString(PositionGetDouble(POSITION_VOLUME), 2),
            " entree ", DoubleToString(PositionGetDouble(POSITION_PRICE_OPEN), _Digits));
     }
   else
      if(!has && g_posTicket != 0)
        {
         PrintTradeResult(g_posTicket);
         g_posTicket = 0;
         g_beDone    = false;
         g_trailDone = false;
         g_longAlert = false;
        }
  }

//+------------------------------------------------------------------+
//| Resultat d'une position fermee                                   |
//+------------------------------------------------------------------+
void PrintTradeResult(ulong positionId)
  {
   if(positionId == 0)
      return;
   if(!HistorySelectByPosition((long)positionId))
     {
      Print("Position #", positionId, " fermee (historique indisponible).");
      return;
     }

   int    total  = HistoryDealsTotal();
   double net    = 0;
   double volume = 0;
   double close  = 0;

   for(int i = 0; i < total; i++)
     {
      ulong deal = HistoryDealGetTicket(i);
      if(deal == 0)
         continue;
      net += HistoryDealGetDouble(deal, DEAL_PROFIT)
             + HistoryDealGetDouble(deal, DEAL_SWAP)
             + HistoryDealGetDouble(deal, DEAL_COMMISSION);
      if((long)HistoryDealGetInteger(deal, DEAL_ENTRY) != DEAL_ENTRY_IN)
        {
         volume = HistoryDealGetDouble(deal, DEAL_VOLUME);
         close  = HistoryDealGetDouble(deal, DEAL_PRICE);
        }
     }

   string verdict = (net > 0 ? "gain" : (net < 0 ? "perte" : "neutre"));
   Print("Position fermee #", positionId, " lots ", DoubleToString(volume, 2),
         " cloture ", DoubleToString(close, _Digits),
         " resultat net ", DoubleToString(net, 2), " (", verdict, ").");
  }

//+------------------------------------------------------------------+
//| Une position de cet EA est-elle ouverte sur ce symbole ?         |
//+------------------------------------------------------------------+
bool HasOpenPosition(ulong &ticket)
  {
   ticket = 0;
   int total = PositionsTotal();
   for(int i = total - 1; i >= 0; i--)
     {
      ulong current = PositionGetTicket(i);
      if(current == 0)
         continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol)
         continue;
      if((long)PositionGetInteger(POSITION_MAGIC) != InpMagic)
         continue;
      ticket = current;
      return true;
     }
   return false;
  }

//+------------------------------------------------------------------+
//| Spread                                                           |
//+------------------------------------------------------------------+
int GetSpreadPoints()
  {
   long spread = SymbolInfoInteger(_Symbol, SYMBOL_SPREAD);
   if(spread > 0)
      return (int)spread;

   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   if(bid <= 0 || ask <= 0 || _Point <= 0)
      return 999999;
   return (int)MathRound((ask - bid) / _Point);
  }

bool IsSpreadValid()
  {
   if(InpMaxSpreadPoints <= 0)
      return true;
   return GetSpreadPoints() <= InpMaxSpreadPoints;
  }

//+------------------------------------------------------------------+
//| Filtre ATR                                                       |
//+------------------------------------------------------------------+
bool IsATRValid(double atrValue)
  {
   if(InpAtrMinPoints <= 0)
      return true;
   double minimum = InpAtrMinPoints * _Point;
   return (atrValue >= minimum);
  }

//+------------------------------------------------------------------+
//| Heures de trading (heure du serveur)                             |
//+------------------------------------------------------------------+
bool IsTradingTime()
  {
   if(!InpUseTradingHours)
      return true;

   MqlDateTime dt;
   TimeToStruct(TimeCurrent(), dt);
   int hour = dt.hour;

   if(InpStartHour == InpEndHour)
      return true;                                 // plage complete
   if(InpStartHour < InpEndHour)
      return (hour >= InpStartHour && hour < InpEndHour);

   // plage qui passe minuit, par exemple 22h -> 6h
   return (hour >= InpStartHour || hour < InpEndHour);
  }

//+------------------------------------------------------------------+
//| Limite de perte journaliere                                      |
//+------------------------------------------------------------------+
double DailyLossLimit()
  {
   return InpMaxDailyLossUsd * g_unitsPerUsd;
  }

bool IsDailyLossReached()
  {
   double result = TodayRealizedProfit() + FloatingProfit();
   return (result <= -DailyLossLimit());
  }

double TodayRealizedProfit()
  {
   double total = 0;
   datetime from = DayStart();
   if(!HistorySelect(from, TimeCurrent() + 60))
      return 0;

   int deals = HistoryDealsTotal();
   for(int i = 0; i < deals; i++)
     {
      ulong deal = HistoryDealGetTicket(i);
      if(deal == 0)
         continue;
      if((long)HistoryDealGetInteger(deal, DEAL_MAGIC) != InpMagic)
         continue;
      if(HistoryDealGetString(deal, DEAL_SYMBOL) != _Symbol)
         continue;
      total += HistoryDealGetDouble(deal, DEAL_PROFIT)
               + HistoryDealGetDouble(deal, DEAL_SWAP)
               + HistoryDealGetDouble(deal, DEAL_COMMISSION);
     }
   return total;
  }

double FloatingProfit()
  {
   double total = 0;
   int positions = PositionsTotal();
   for(int i = 0; i < positions; i++)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol)
         continue;
      if((long)PositionGetInteger(POSITION_MAGIC) != InpMagic)
         continue;
      total += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
     }
   return total;
  }

//+------------------------------------------------------------------+
//| Nombre de trades du jour                                         |
//+------------------------------------------------------------------+
int CountTodayTrades()
  {
   int count = 0;
   datetime from = DayStart();
   if(!HistorySelect(from, TimeCurrent() + 60))
      return 0;

   int deals = HistoryDealsTotal();
   for(int i = 0; i < deals; i++)
     {
      ulong deal = HistoryDealGetTicket(i);
      if(deal == 0)
         continue;
      if((long)HistoryDealGetInteger(deal, DEAL_MAGIC) != InpMagic)
         continue;
      if(HistoryDealGetString(deal, DEAL_SYMBOL) != _Symbol)
         continue;
      if((long)HistoryDealGetInteger(deal, DEAL_ENTRY) != DEAL_ENTRY_IN)
         continue;
      count++;
     }
   return count;
  }

bool IsMaxTradesReached()
  {
   if(InpMaxTradesPerDay <= 0)
      return false;
   return CountTodayTrades() >= InpMaxTradesPerDay;
  }

//+------------------------------------------------------------------+
//| Gains consecutifs et progression du lot                          |
//+------------------------------------------------------------------+
int CountConsecutiveWins()
  {
   datetime from = TimeCurrent() - 30 * 86400;
   if(g_resetWinsFrom > from)
      from = g_resetWinsFrom;
   if(!HistorySelect(from, TimeCurrent() + 60))
      return 0;

   int wins  = 0;
   int deals = HistoryDealsTotal();
   for(int i = deals - 1; i >= 0; i--)          // du plus recent au plus ancien
     {
      ulong deal = HistoryDealGetTicket(i);
      if(deal == 0)
         continue;
      long entry = (long)HistoryDealGetInteger(deal, DEAL_ENTRY);
      if(entry == DEAL_ENTRY_IN)
         continue;
      if((long)HistoryDealGetInteger(deal, DEAL_MAGIC) != InpMagic)
         continue;
      if(HistoryDealGetString(deal, DEAL_SYMBOL) != _Symbol)
         continue;

      double net = HistoryDealGetDouble(deal, DEAL_PROFIT)
                   + HistoryDealGetDouble(deal, DEAL_SWAP)
                   + HistoryDealGetDouble(deal, DEAL_COMMISSION);
      if(net > 0)
         wins++;
      else
         break;                                  // une perte remet le compteur a zero
     }
   return wins;
  }

void ResetLotProgression()
  {
   g_resetWinsFrom = TimeCurrent();
   Print("Progression du lot remise a zero manuellement. Retour au lot de base.");
  }

double GetCurrentLot(double slDistance)
  {
   double lot       = InpFixedLot;
   double volumeMin = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);

   if(InpUseLotProgression)
     {
      int wins = CountConsecutiveWins();
      if(InpWinsLevel2 > 0 && wins >= InpWinsLevel2)
         lot = InpLotLevel2;
      else
         if(InpWinsLevel1 > 0 && wins >= InpWinsLevel1)
            lot = InpLotLevel1;

      Print("Progression du lot : ", wins, " gain(s) consecutif(s), lot retenu ",
            DoubleToString(lot, 2), ".");
      if(wins == 0 && InpResetAfterLoss)
         lot = InpFixedLot;                      // apres une perte : lot de base
     }
   else
      if(InpUseRiskPercent)
        {
         double equity      = AccountInfoDouble(ACCOUNT_EQUITY);
         double riskMoney   = equity * InpRiskPercent / 100.0;
         double lossPerLot  = LossPerLot(slDistance);
         if(lossPerLot <= 0)
           {
            Print("ERREUR : valeur du tick inexploitable, calcul de lot impossible.");
            return 0;
           }
         lot = riskMoney / lossPerLot;
        }

   //--- plafond absolu de lot, quel que soit le mode de calcul
   if(InpMaxLot > 0 && lot > InpMaxLot)
     {
      Print("Lot plafonne : ", DoubleToString(lot, 2), " ramene a ",
            DoubleToString(InpMaxLot, 2), ".");
      lot = InpMaxLot;
     }

   lot = NormalizeLot(lot);

   //--- plafond de risque par trade
   double maxRisk   = InpMaxRiskUsd * g_unitsPerUsd;
   double riskOfLot = LossPerLot(slDistance) * lot;
   if(riskOfLot > maxRisk)
     {
      double allowed = maxRisk / LossPerLot(slDistance);
      double reduced = NormalizeLot(allowed);
      Print("Risque trop eleve pour ce lot (", DoubleToString(riskOfLot, 2),
            " unites), reduction a ", DoubleToString(reduced, 2), ".");
      lot = reduced;
      if(lot < volumeMin)
        {
         Print("Refus : meme le lot minimum depasse le risque maximum autorise.");
         return 0;
        }
     }

   if(lot <= 0)
     {
      Print("ERREUR : lot calcule nul.");
      return 0;
     }
   return lot;
  }

//+------------------------------------------------------------------+
//| Valeur de perte d'un lot pour une distance de stop               |
//+------------------------------------------------------------------+
double LossPerLot(double slDistancePrice)
  {
   double tickSize  = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   double tickValue = TickValueLoss();
   if(tickSize <= 0 || tickValue <= 0)
      return 0;
   return (slDistancePrice / tickSize) * tickValue;
  }

double TickValueLoss()
  {
   double value = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE_LOSS);
   if(value <= 0)
      value = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE);
   return value;
  }

//+------------------------------------------------------------------+
//| Marge suffisante ?                                               |
//+------------------------------------------------------------------+
bool IsLotAllowedByMargin(double lot, double price, ENUM_ORDER_TYPE type)
  {
   double margin = 0;
   if(!OrderCalcMargin(type, _Symbol, lot, price, margin))
     {
      Print("Refus : calcul de marge impossible.");
      return false;
     }
   double freeMargin = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   if(margin > freeMargin * InpMaxMarginUsage)
     {
      Print("Refus : marge demandee ", DoubleToString(margin, 2), " superieure a ",
            DoubleToString(freeMargin * InpMaxMarginUsage, 2), " disponibles.");
      return false;
     }
   return true;
  }

//+------------------------------------------------------------------+
//| Fermeture pour limite de risque                                  |
//+------------------------------------------------------------------+
void CloseAllIfRiskLimit(string reason)
  {
   ulong ticket = 0;
   if(!HasOpenPosition(ticket))
     {
      LogOncePerDay(g_lastBlockDay, "Limite atteinte (" + reason + ") : plus aucun nouvel ordre aujourd'hui.");
      return;
     }

   Print("Limite atteinte (", reason, ") : fermeture de la position #", ticket, ".");
   if(!trade.PositionClose(ticket))
      Print("Echec de la fermeture. Code ", trade.ResultRetcode(), " : ", trade.ResultRetcodeDescription());
  }

//+------------------------------------------------------------------+
//| Mode de compte                                                   |
//+------------------------------------------------------------------+
void DetectAccountMode()
  {
   if(InpAccountMode == ACC_CENT)
     {
      g_isCent      = true;
      g_modeKnown   = true;
      g_unitsPerUsd = 100.0;
      Print("Compte Cent selectionne.");
      Print("ATTENTION : sur un compte Cent, les montants sont souvent affiches en centimes.");
      Print("            Perte journaliere demandee : ", DoubleToString(InpMaxDailyLossUsd, 2),
            " USD, soit ", DoubleToString(DailyLossLimit(), 2), " unites du compte.");
      return;
     }

   if(InpAccountMode == ACC_STANDARD)
     {
      g_isCent      = false;
      g_modeKnown   = true;
      g_unitsPerUsd = 1.0;
      Print("Compte Standard selectionne. Calculs en USD.");
      return;
     }

   //--- mode automatique
   Print("Mode automatique : analyse du compte.");
   string evidence = "";
   bool   cent     = IsCentAccount(evidence);
   bool   certain  = (StringLen(evidence) > 0);

   if(!certain)
     {
      g_isCent    = false;
      g_modeKnown = false;
      Print("Detection du compte incertaine : aucune preuve fiable trouvee.");
      Print("  Devise du compte : ", AccountInfoString(ACCOUNT_CURRENCY));
      Print("  Solde : ", DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE), 2));
      Print("  Serveur : ", AccountInfoString(ACCOUNT_SERVER));
      Print("  Lot minimum : ", DoubleToString(SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN), 2));
      Print("Selectionnez Standard ou Cent dans les parametres. Aucun ordre ne sera envoye d'ici la.");
      return;
     }

   g_isCent    = cent;
   g_modeKnown = true;
   g_unitsPerUsd = (cent ? 100.0 : 1.0);

   if(cent)
     {
      Print("Compte Cent detecte (", evidence, ").");
      Print("ATTENTION : les montants peuvent etre affiches en centimes. Perte journaliere de ",
            DoubleToString(InpMaxDailyLossUsd, 2), " USD = ", DoubleToString(DailyLossLimit(), 2),
            " unites du compte.");
     }
   else
      Print("Compte Standard detecte (", evidence, "). Calculs en USD.");
  }

bool IsCentAccount(string &evidence)
  {
   evidence = "";
   string currency = AccountInfoString(ACCOUNT_CURRENCY);
   string server   = AccountInfoString(ACCOUNT_SERVER);
   string company  = AccountInfoString(ACCOUNT_COMPANY);

   string curUpper = currency;
   string srvLower = server;
   string cmpLower = company;
   StringToUpper(curUpper);
   StringToLower(srvLower);
   StringToLower(cmpLower);

   if(StringFind(curUpper, "USC") == 0 || StringFind(curUpper, "CENT") >= 0 ||
      StringFind(curUpper, "EUC") == 0 || StringFind(curUpper, "GBC") == 0)
     {
      evidence = "devise " + currency;
      return true;
     }

   if(StringFind(srvLower, "cent") >= 0)
     {
      evidence = "serveur " + server;
      return true;
     }

   if(StringFind(cmpLower, "cent") >= 0)
     {
      evidence = "societe " + company;
      return true;
     }

   if(curUpper == "USD" || curUpper == "EUR" || curUpper == "GBP" || curUpper == "JPY" ||
      curUpper == "CHF" || curUpper == "AUD" || curUpper == "CAD")
     {
      evidence = "devise standard " + currency;
      return false;
     }

   //--- aucune preuve : le mode reste incertain
   return false;
  }

//+------------------------------------------------------------------+
//| Outils                                                           |
//+------------------------------------------------------------------+
datetime DayStart()
  {
   MqlDateTime dt;
   TimeToStruct(TimeCurrent(), dt);
   dt.hour = 0;
   dt.min  = 0;
   dt.sec  = 0;
   return StructToTime(dt);
  }

double StopsLevelPrice()
  {
   long stops  = SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL);
   long freeze = SymbolInfoInteger(_Symbol, SYMBOL_TRADE_FREEZE_LEVEL);
   long level  = (stops > freeze ? stops : freeze);
   return (double)level * _Point;
  }

double EffectiveSlDistance()
  {
   double wanted = InpSlPoints * _Point;
   double minD   = StopsLevelPrice();
   if(wanted < minD)
      return minD;
   return wanted;
  }

double EffectiveTpDistance()
  {
   double wanted = InpTpPoints * _Point;
   double minD   = StopsLevelPrice();
   if(wanted < minD)
      return minD;
   return wanted;
  }

double NormalizePrice(double price)
  {
   int digits = (int)SymbolInfoInteger(_Symbol, SYMBOL_DIGITS);
   return NormalizeDouble(price, digits);
  }

double NormalizeLot(double lot)
  {
   double volumeMin  = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double volumeMax  = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double volumeStep = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);

   if(volumeStep <= 0)
      volumeStep = 0.01;

   lot = MathFloor(lot / volumeStep + 0.0000001) * volumeStep;
   if(lot < volumeMin)
      lot = volumeMin;
   if(lot > volumeMax)
      lot = volumeMax;

   return NormalizeDouble(lot, LotDigits(volumeStep));
  }

int LotDigits(double step)
  {
   for(int d = 0; d <= 8; d++)
     {
      if(MathAbs(step - NormalizeDouble(step, d)) < 1e-9)
         return d;
     }
   return 2;
  }

string OrderComment(string direction)
  {
   string base = InpComment + " " + direction;
   if(StringLen(base) > 31)
      base = StringSubstr(base, 0, 31);
   return base;
  }

void LogOncePerDay(int &lastDay, string message)
  {
   MqlDateTime dt;
   TimeToStruct(TimeCurrent(), dt);
   int today = dt.day_of_year * 10000 + dt.year;
   if(lastDay == today)
      return;
   lastDay = today;
   Print(message);
  }
//+------------------------------------------------------------------+
