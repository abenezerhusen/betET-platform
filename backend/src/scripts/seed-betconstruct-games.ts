/**
 * Seed the Pascal Games (BetConstruct RGS) game catalogue manually.
 *
 * Used when the Get Games (CMS) sync is not available: the operator supplied
 * the game lists directly (Game ID + name). All BetConstruct studios launch
 * through the same RGS/partner/wallet we already wired, so every game below is
 * registered under the single `pascal-games` provider and auto-surfaces in the
 * user panel's existing Available Games list (no frontend change).
 *
 * The launch gameId is the big numeric platform/casino Game ID (used verbatim
 * in authorization.php?gameId=...). Re-runnable: upserts by (provider_id, game_id).
 *
 *   npx tsx src/scripts/seed-betconstruct-games.ts
 *
 * Env:
 *   BC_GAMES_TENANT     tenant UUID (default: platform default tenant)
 *   BC_GAMES_ALL_TENANTS=true  seed every tenant that has the provider
 */
import { withTenantClient } from '../infrastructure/db/tenant-client';

const DEFAULT_TENANT = '1c7764a5-a7cf-41af-a570-3562d51442ad';

interface Game {
  id: string;
  name: string;
}

// ── Pascal Gaming — Slots (62) ─────────────────────────────────────────────
const PASCAL_SLOTS: Game[] = [
  { id: '420030714', name: 'Inner Eye' },
  { id: '420030269', name: 'The Time' },
  { id: '420032128', name: 'Honey Money' },
  { id: '420032499', name: '20 Hot Seven' },
  { id: '420032500', name: '40 Hot Seven' },
  { id: '420033722', name: '100 Hot Seven' },
  { id: '426634127', name: 'Extra King' },
  { id: '426634128', name: 'Extra King 40' },
  { id: '426634129', name: 'Extra King 100' },
  { id: '420032497', name: 'Spicy Seven' },
  { id: '420032498', name: 'Spicy Seven 20' },
  { id: '426639192', name: 'Hallo Win' },
  { id: '426634065', name: 'Champions Cup' },
  { id: '420031706', name: 'Pumpkin Payday' },
  { id: '420032501', name: 'Christmas Spins' },
  { id: '420031709', name: 'Golden Tree' },
  { id: '420032820', name: 'Golden Tree 40' },
  { id: '420032821', name: 'Golden Tree 100' },
  { id: '420019257', name: 'Wild Weed' },
  { id: '420031708', name: 'Fruity Clover 100' },
  { id: '420019859', name: 'Fruity Clover 40' },
  { id: '420019858', name: 'Fruity Clover 20' },
  { id: '420031707', name: 'Fruity Clover 5' },
  { id: '500043494', name: 'Fortune Don Tiger' },
  { id: '555570232', name: 'Fortune Master Goat' },
  { id: '500007929', name: 'Victory Coins' },
  { id: '426640044', name: 'Christmas Tree' },
  { id: '500000728', name: 'The Golden Egg' },
  { id: '500008078', name: 'Golden Tree: Buy Bonus' },
  { id: '500009651', name: '20 Super Blaze' },
  { id: '500009652', name: '40 Super Blaze' },
  { id: '500009653', name: '100 Super Blaze' },
  { id: '500009056', name: '20 Burning Blaze' },
  { id: '500009057', name: '40 Burning Blaze' },
  { id: '500009058', name: '100 Burning Blaze' },
  { id: '500009059', name: '40 Burning Blaze 6 Reels' },
  { id: '500009875', name: '20 Dazzling Fire' },
  { id: '500009060', name: 'Flaming Heart' },
  { id: '500009873', name: '40 Super Blaze: Fortune Chest' },
  { id: '500022232', name: '100 Super Blaze: Fortune Chest' },
  { id: '500009969', name: 'Party Vibes' },
  { id: '500009970', name: 'Party Vibes: Buy Bonus' },
  { id: '500009054', name: 'Dazzling Crown' },
  { id: '500009874', name: '5 Dazzling Fire' },
  { id: '500010277', name: 'Dazzling Crown Fortune Chest' },
  { id: '500022231', name: 'Dazzling Fire Fortune Chest' },
  { id: '500009401', name: '40 Burning Blaze Fortune Chest' },
  { id: '500010057', name: '100 Burning Blaze Fortune Chest' },
  { id: '500043403', name: '40 Burning Blaze 6 Reels Fortune Chest' },
  { id: '500043612', name: 'Franken Alive' },
  { id: '555558647', name: 'Juicy Storm' },
  { id: '500010058', name: 'Golden Tree 100: Buy Bonus' },
  { id: '555570749', name: 'Juicy Storm Xmas' },
  { id: '555558630', name: 'Book of The Sun' },
  { id: '555570971', name: 'Sugar Baloon' },
  { id: '555573042', name: 'The God Of Atlantis' },
  { id: '555579757', name: 'Golden Tree: Buy Bonus 20,000' },
  { id: '555574078', name: 'Juicy Storm 1000' },
  { id: '555576715', name: 'Fortune Tao Panda' },
  { id: '555600038', name: 'Fortune Capinho' },
  { id: '555600037', name: 'Honey Money 1000' },
  { id: '555579840', name: 'Golden Tree Dice' },
];

// ── Kiss Gaming — Slots (26) ───────────────────────────────────────────────
// Launch id = "Platform Game ID" column (the 5xxxxxxxx value). "Upcoming"
// titles with no platform id are intentionally omitted.
const KISS_SLOTS: Game[] = [
  { id: '500011111', name: 'Royal Fruits' },
  { id: '500022269', name: 'Royal Bell' },
  { id: '500023164', name: 'Royal Bell 20' },
  { id: '500023179', name: 'Royal Bell 40' },
  { id: '500023214', name: 'Royal Bell Extra 40' },
  { id: '500023229', name: 'Mega Seven 20' },
  { id: '500043250', name: 'Mega Seven 40' },
  { id: '500043283', name: 'Mega Seven 100' },
  { id: '555559226', name: 'Jelly Gum' },
  { id: '555580067', name: 'Six Shots Legends' },
  { id: '555575235', name: 'Hot 20 Jackpot Clover' },
  { id: '555575236', name: 'Hot 40 Jackpot Clover' },
  { id: '555600715', name: 'Midnight Jackpot Clover' },
  { id: '555600782', name: 'Jungle Treasure' },
  { id: '555601509', name: 'Disco Fruto' },
  { id: '555601380', name: 'Evra Slot' },
  { id: '555601558', name: 'Slodinho 10x' },
  { id: '555601770', name: 'Dragon Fruit' },
  { id: '555606003', name: 'Ocean Odyssey' },
  { id: '555605935', name: 'Top Rollers' },
  { id: '555606448', name: 'Tribal Troves' },
  { id: '555606545', name: 'Hello Win' },
  { id: '555606709', name: 'Lupa Roma' },
  { id: '555608406', name: 'Kiss XMas' },
  { id: '555608651', name: '20 Crown Jackpot Clover' },
  { id: '555608652', name: '40 Crown Jackpot Clover' },
];

// ── CreedRoomz — Live Casino (153) ─────────────────────────────────────────
// Launch id = the "Game Id" column from the operator's live-casino sheet.
const CREEDROOMZ_LIVE: Game[] = [
  { id: '400044067', name: 'Speed Baccarat VIP' },
  { id: '400044068', name: 'No Commission Baccarat VIP' },
  { id: '40003398', name: 'Speed Baccarat C' },
  { id: '40003399', name: 'No Commission Baccarat C' },
  { id: '40003396', name: 'Speed Baccarat B' },
  { id: '40003397', name: 'No Commission Baccarat B' },
  { id: '40003394', name: 'Speed Baccarat A' },
  { id: '40003395', name: 'No Commission Baccarat A' },
  { id: '40003334', name: 'Speed Baccarat H' },
  { id: '40003335', name: 'No Commission Baccarat H' },
  { id: '40003123', name: 'Speed Baccarat E' },
  { id: '40003321', name: 'No Commission Baccarat E' },
  { id: '40003124', name: 'Speed Baccarat D' },
  { id: '40003322', name: 'No Commission Baccarat D' },
  { id: '40003327', name: 'Speed Baccarat G' },
  { id: '40003328', name: 'No Commission Baccarat G' },
  { id: '40003325', name: 'Speed Baccarat F' },
  { id: '40003326', name: 'No Commission Baccarat F' },
  { id: '400044044', name: 'Speed Baccarat I' },
  { id: '400044069', name: 'No Commission Baccarat I' },
  { id: '400044045', name: 'Speed Baccarat J' },
  { id: '400044070', name: 'No Commission Baccarat J' },
  { id: '40003331', name: 'Filipino Speed Baccarat A' },
  { id: '40003332', name: 'No Commission Baccarat Filipino A' },
  { id: '40003329', name: 'Filipino Speed Baccarat B' },
  { id: '40003330', name: 'No Commission Baccarat Filipino B' },
  { id: '40003400', name: 'Korean Speed Baccarat B' },
  { id: '40003401', name: 'No Commission Korean Baccarat B' },
  { id: '40003122', name: 'Korean Speed Baccarat A' },
  { id: '40003323', name: 'No Commission Korean Baccarat A' },
  { id: '40003139', name: 'Roulette Arabic A' },
  { id: '400040319', name: 'Aurum Roulette Arabic A' },
  { id: '400044032', name: 'Roulette Arabic B' },
  { id: '400044004', name: 'Aurum Roulette Arabic B' },
  { id: '40003105', name: 'Roulette Armenian' },
  { id: '400040314', name: 'Aurum Roulette Armenian' },
  { id: '3001055', name: 'Auto Roulette Speed' },
  { id: '400040311', name: 'Aurum Auto Roulette Speed' },
  { id: '40003103', name: 'Auto Roulette' },
  { id: '400040313', name: 'Aurum Auto Roulette' },
  { id: '400044042', name: 'Auto Roulette B' },
  { id: '400044007', name: 'Aurum Auto Roulette B' },
  { id: '420019585', name: 'Auto Roulette Luxe' },
  { id: '420019586', name: 'Aurum Auto Roulette Luxe' },
  { id: '400040670', name: 'Kickoff Roulette Ronaldinho' },
  { id: '400040781', name: 'Roulette Brasileira' },
  { id: '400040782', name: 'Aurum Roulette Brasileira' },
  { id: '400032371', name: 'Kickoff Roulette' },
  { id: '400032362', name: 'Roulette Aurum' },
  { id: '40003094', name: 'Roulette A' },
  { id: '400040312', name: 'Aurum Roulette A' },
  { id: '400040638', name: 'Roulette Speed' },
  { id: '400040640', name: 'Aurum Roulette Speed' },
  { id: '400040792', name: 'Immersion Roulette' },
  { id: '400040793', name: 'Aurum Immersion Roulette' },
  { id: '400040621', name: 'Roulette PopOK' },
  { id: '400040629', name: 'Aurum Roulette PopOK' },
  { id: '550033', name: 'Aurum Roulette French' },
  { id: '550032', name: 'Roulette French' },
  { id: '12124593', name: 'Roulette Kurdish' },
  { id: '12124592', name: 'Aurum Roulette Kurdish' },
  { id: '40003107', name: 'Roulette Persian' },
  { id: '400040316', name: 'Aurum Roulette Persian' },
  { id: '10412186', name: 'Roulette Swahili' },
  { id: '10412187', name: 'Aurum Roulette Swahili' },
  { id: '40003106', name: 'Roulette Turkish A' },
  { id: '400040315', name: 'Aurum Roulette Turkish A' },
  { id: '400044016', name: 'Roulette Turkish B' },
  { id: '400044001', name: 'Aurum Roulette Turkish B' },
  { id: '40003095', name: 'Bet On Poker' },
  { id: '400031662', name: 'Russian Poker A' },
  { id: '400032365', name: 'Keno Live' },
  { id: '400040573', name: 'Sic Bo' },
  { id: '400040639', name: 'Aurum Sic Bo' },
  { id: '40003126', name: 'Classic Baccarat' },
  { id: '40003097', name: 'Dragon Tiger' },
  { id: '400031893', name: 'Casino Holdem' },
  { id: '400040324', name: 'Swift Roulette 8 IN ONE' },
  { id: '420016141', name: 'Cashout Blackjack' },
  { id: '42001611', name: 'Andar Bahar A' },
  { id: '550028', name: 'Speed Blackjack Brazilian A' },
  { id: '420016100', name: 'Speed Blackjack A' },
  { id: '42001610', name: 'Speed Blackjack B' },
  { id: '420016101', name: 'Speed Blackjack C' },
  { id: '420016102', name: 'Speed Blackjack D' },
  { id: '550027', name: 'Teen Patti' },
  { id: '10412156', name: 'BlackJack Arabic B' },
  { id: '10412155', name: 'BlackJack Arabic A' },
  { id: '400044033', name: 'BlackJack Arabic D' },
  { id: '400044034', name: 'BlackJack Arabic E' },
  { id: '400044013', name: 'BlackJack Arabic C' },
  { id: '10412147', name: 'BlackJack Armenian B' },
  { id: '10412146', name: 'BlackJack Armenian A' },
  { id: '400040794', name: 'BlackJack Brazilian C' },
  { id: '10412157', name: 'BlackJack Brazilian A' },
  { id: '10412158', name: 'BlackJack Brazilian B' },
  { id: '10412180', name: 'BlackJack VIP C' },
  { id: '420019583', name: 'BlackJack Creed P' },
  { id: '10412159', name: 'BlackJack Creed Q' },
  { id: '10412143', name: 'BlackJack VIP B' },
  { id: '10412142', name: 'BlackJack VIP A' },
  { id: '10412141', name: 'BlackJack Premium A' },
  { id: '10412140', name: 'BlackJack Private B' },
  { id: '10412139', name: 'BlackJack Private A' },
  { id: '10412138', name: 'BlackJack Creed O' },
  { id: '10412136', name: 'BlackJack Creed M' },
  { id: '10412135', name: 'BlackJack Creed L' },
  { id: '10412134', name: 'BlackJack Creed K' },
  { id: '10412132', name: 'BlackJack Creed G' },
  { id: '10412131', name: 'BlackJack Creed F' },
  { id: '10412130', name: 'BlackJack Creed E' },
  { id: '10412129', name: 'BlackJack Creed D' },
  { id: '10412128', name: 'BlackJack Creed C' },
  { id: '10412127', name: 'BlackJack Creed B' },
  { id: '10412126', name: 'BlackJack Creed A' },
  { id: '40003374', name: 'BlackJack Creed H' },
  { id: '40003373', name: 'BlackJack Creed I' },
  { id: '400044017', name: 'BlackJack A' },
  { id: '400044018', name: 'BlackJack B' },
  { id: '12124586', name: 'BlackJack Private C' },
  { id: '400044019', name: 'BlackJack C' },
  { id: '400044020', name: 'BlackJack D' },
  { id: '400044026', name: 'BlackJack Private D' },
  { id: '12124591', name: 'BlackJack Kurdish A' },
  { id: '10412151', name: 'BlackJack Persian D' },
  { id: '10412150', name: 'BlackJack Persian C' },
  { id: '10412149', name: 'BlackJack Persian B' },
  { id: '10412148', name: 'BlackJack Persian A' },
  { id: '10412145', name: 'BlackJack Russian B' },
  { id: '10412144', name: 'BlackJack Russian A' },
  { id: '10412154', name: 'BlackJack Turkish A' },
  { id: '10412153', name: 'BlackJack Turkish B' },
  { id: '10412152', name: 'BlackJack Turkish C' },
  { id: '400044015', name: 'BlackJack Turkish D' },
  { id: '400044027', name: 'BlackJack Private Turkish E' },
  { id: '400044009', name: 'BlackJack Turkish E' },
  { id: '40003333', name: 'Free Bet BlackJack Brazilian A' },
  { id: '10412179', name: 'Free Bet BlackJack VIP A' },
  { id: '12124582', name: 'Free Bet BlackJack CREED C' },
  { id: '12124581', name: 'Free Bet BlackJack CREED B' },
  { id: '12124580', name: 'Free Bet BlackJack CREED A' },
  { id: '12124583', name: 'Free Bet BlackJack Fiesta' },
  { id: '10412177', name: 'Free Bet BlackJack Turkish A' },
  { id: '400032367', name: 'Richie Wheel' },
  { id: '550031', name: 'Crypto Market' },
  { id: '400040663', name: 'Maradona Run' },
  { id: '400040666', name: 'The Road To Eldorado' },
  { id: '400044064', name: 'Lucky Colors' },
  { id: '400044063', name: 'Avi Crash' },
  { id: '400044065', name: 'Bac Dice' },
  { id: '400044062', name: 'Aurum Bac Dice' },
  { id: '400044066', name: 'The Choice' },
  { id: '400032374', name: 'Inferno Roulette' },
];

// ── PopOK Gaming — Slots (127) ─────────────────────────────────────────────
// Launch id = the "Game ID" column (big numeric). The small gameId in the demo
// links (pokgaming.com/?gameId=1…) is PopOK-internal and NOT used for launch.
const POPOK_SLOTS: Game[] = [
  { id: '400041200', name: 'Blazing Hot' },
  { id: '400041201', name: 'Diamond Flash' },
  { id: '400041202', name: 'Ultra Hot' },
  { id: '400041203', name: '20 Lucky Bell' },
  { id: '400041204', name: '40 Lucky Bell' },
  { id: '400041205', name: 'Hot Bar' },
  { id: '400041206', name: '20 Hot Bar' },
  { id: '400041207', name: '40 Hot Bar' },
  { id: '400041208', name: '40 Hot Bar Extra' },
  { id: '400041209', name: '100 Lucky Bell' },
  { id: '400041210', name: 'Lucky Jungle' },
  { id: '400041211', name: 'Lucky Jungle 1024' },
  { id: '400041212', name: 'Novel of Alexander' },
  { id: '400041213', name: "Sultan's Tale" },
  { id: '400041214', name: 'Los Apaches' },
  { id: '400041215', name: 'Magic Treasures of Egypt' },
  { id: '400041550', name: 'Lost Treasure' },
  { id: '400041551', name: 'Yummy' },
  { id: '400041552', name: 'Ultra Wheel' },
  { id: '400041553', name: 'Huga Chaga' },
  { id: '400041554', name: 'Yummy: Trick or Treat' },
  { id: '400041555', name: 'Octopus Life' },
  { id: '400041556', name: 'Mega Joker' },
  { id: '400041558', name: 'Frozen Fruits' },
  { id: '400041559', name: "Happy Valentine's Day" },
  { id: '400041561', name: 'Hot Muchacho' },
  { id: '400041562', name: "Lucky Patrick's Day" },
  { id: '400041563', name: 'Crazy Poki' },
  { id: '400041564', name: 'Happy Easter' },
  { id: '400041565', name: 'Diamond Phantom' },
  { id: '420013999', name: 'Goddesses of Zeus' },
  { id: '420014020', name: 'Vikings Mystery' },
  { id: '420014050', name: 'Lucky Smile' },
  { id: '420014054', name: 'Flaming Fruit' },
  { id: '420014055', name: 'Era of Dragons' },
  { id: '420014063', name: 'Richy Panda' },
  { id: '420014069', name: 'Temple of Heroes' },
  { id: '420014073', name: 'Los Toros' },
  { id: '420014074', name: 'Gold of Egypt' },
  { id: '420014079', name: 'Poki Wild' },
  { id: '420014080', name: 'FruitBall' },
  { id: '420014081', name: 'Flaming Phoenix' },
  { id: '420015578', name: 'Ho Ho Ho' },
  { id: '420016193', name: 'Incredible Genie' },
  { id: '420016823', name: 'Hot Angels' },
  { id: '420018120', name: 'Black Booze' },
  { id: '420018238', name: 'Wild Queen' },
  { id: '420018947', name: 'Ronin' },
  { id: '420019823', name: 'Wukong' },
  { id: '420019184', name: 'FastMaster' },
  { id: '420030043', name: 'Fast Fruits' },
  { id: '420030430', name: 'The Power of Kitsune' },
  { id: '420030501', name: 'Milky Farm' },
  { id: '420030769', name: 'Magic Time' },
  { id: '420030838', name: 'Age of Vikings' },
  { id: '420030878', name: 'Akn of Providence' },
  { id: '420031262', name: 'Milky Farm: Buy Feature' },
  { id: '420031957', name: 'King Craft: Menomin' },
  { id: '420032679', name: 'Mr. First Lucky Wheel' },
  { id: '426633712', name: 'White Mustang' },
  { id: '426633950', name: 'Royal Flash' },
  { id: '426634311', name: 'Wild Shamrocks' },
  { id: '426635140', name: 'Fiery Fruits More Spins' },
  { id: '426636162', name: 'Pirate Fortune' },
  { id: '426636516', name: 'Mega Diamonds' },
  { id: '426636898', name: 'Lucky Clover' },
  { id: '426637067', name: 'Time Travelers Hacivat and Karagoz' },
  { id: '426639194', name: 'Spinosaurus' },
  { id: '426639191', name: 'Fortune Panda' },
  { id: '426639318', name: 'Rico Gorila' },
  { id: '426639335', name: 'Crazy Poki Boo' },
  { id: '426639421', name: 'Sumo Baby' },
  { id: '426639563', name: 'YO Dragon' },
  { id: '426639999', name: 'Papai Noel da Fortuna' },
  { id: '441450570', name: 'Book of Sherlock' },
  { id: '441450571', name: 'Fiesta' },
  { id: '500000422', name: 'Eye on the Money' },
  { id: '500001017', name: '777 Triple Sevens' },
  { id: '500006666', name: 'Diamond Flash Buy Bonus' },
  { id: '500007824', name: 'Royal Flash Buy Bonus' },
  { id: '500007825', name: "Lion's Legacy" },
  { id: '500008675', name: 'Rico Rabbit' },
  { id: '500008676', name: 'Rico DJ' },
  { id: '500008678', name: 'Alpaca Pays' },
  { id: '500009026', name: 'Fiery Fruits Sixfold' },
  { id: '500009491', name: 'Rico Tiger' },
  { id: '500009689', name: 'Paradise Beach' },
  { id: '500010031', name: 'Bon Bon' },
  { id: '500011228', name: 'Holi Fest' },
  { id: '500043624', name: 'Jaguar Dojo' },
  { id: '500043293', name: 'Rico Toucano' },
  { id: '555559124', name: 'Night Wolf' },
  { id: '555559436', name: 'Lady Monopz' },
  { id: '555570959', name: 'Master Raccoon' },
  { id: '555572038', name: 'Cavalo de Fogo Fortune' },
  { id: '555572771', name: 'Moonlight Angel' },
  { id: '555573713', name: 'Macaco Milionario' },
  { id: '555573843', name: '20 Royal Hot Lucky Coin' },
  { id: '555573867', name: '40 Royal Hot Lucky Coin' },
  { id: '555573933', name: 'Rico Rhino' },
  { id: '555573985', name: 'Genie Fortune' },
  { id: '555574023', name: 'Money Tree' },
  { id: '555574051', name: '40 Money Tree Lucky Coin' },
  { id: '500009236', name: 'Nemrut' },
  { id: '555575182', name: 'Money Tree Buy Bonus' },
  { id: '555575963', name: '40 Diamond Tree Lucky Coin' },
  { id: '555579194', name: 'Fortune Tarta' },
  { id: '555579265', name: 'Fenix da Lava' },
  { id: '555580040', name: 'Ronaldinho Da Sorte' },
  { id: '555600719', name: 'Fortune Empire' },
  { id: '555601375', name: 'Wild Matador' },
  { id: '555601775', name: 'Money Tree Buy Bonus X30000' },
  { id: '555602011', name: 'Money Tree UltraSpin' },
  { id: '555602126', name: 'TORnado' },
  { id: '555602560', name: 'Piggy Dynasty' },
  { id: '555602739', name: 'Clover Tree X30000' },
  { id: '555602806', name: 'Bon Bon Rush' },
  { id: '555602805', name: 'King Lemur' },
  { id: '555606017', name: 'Deus Da Fortuna' },
  { id: '555605837', name: 'Garuda Da Fortuna 1000' },
  { id: '555606406', name: 'Trigger Tree' },
  { id: '555607049', name: 'Joker Ace' },
  { id: '555607241', name: 'Train Express' },
  { id: '555607414', name: 'Mahjong Master' },
  { id: '555608080', name: 'Nile Crocodile' },
  { id: '555608229', name: 'Golden Chick Empire' },
  { id: '555608527', name: 'Candy Crown' },
];

/**
 * Each BetConstruct studio is its own external_game_providers row so the Games
 * page can show one section per provider. All four share the SAME partner id,
 * sealed secret and config (copied from the pascal-games row) — they differ
 * only in slug + display name + which games they hold. The wallet is unaffected:
 * money ops key off the session's provider_id, and signature verification uses
 * the shared key common to all four.
 */
interface Studio {
  slug: string;
  name: string;
  games: Game[];
}
const STUDIOS: Studio[] = [
  { slug: 'pascal-games', name: 'Pascal Games', games: PASCAL_SLOTS },
  { slug: 'kiss-gaming', name: 'Kiss Games', games: KISS_SLOTS },
  { slug: 'popok-gaming', name: 'POPK Games', games: POPOK_SLOTS },
  { slug: 'creedroomz', name: 'CreedRoomz Games', games: CREEDROOMZ_LIVE },
];
const ALL_GAMES: Game[] = STUDIOS.flatMap((s) => s.games);

async function main() {
  // Guard against duplicate launch ids across studios (a dup would overwrite).
  const seen = new Map<string, string>();
  for (const g of ALL_GAMES) {
    if (seen.has(g.id)) {
      throw new Error(`Duplicate game id ${g.id} ("${g.name}" vs "${seen.get(g.id)}")`);
    }
    seen.set(g.id, g.name);
  }

  await withTenantClient({ tenantId: null, bypassRls: true }, async (client) => {
    // Tenants are identified by the existing pascal-games row, which also
    // provides the template secret + config for the sibling providers.
    const tmplQ = await client.query<{
      tenant_id: string;
      base_url: string;
      encrypted_secret: string;
      config: Record<string, unknown>;
    }>(
      // Default = every tenant that has pascal-games (production is single-tenant,
      // so this "just works" without needing the tenant UUID). A specific
      // BC_GAMES_TENANT narrows to one.
      !(process.env.BC_GAMES_TENANT ?? '').trim()
        ? `SELECT tenant_id, base_url, encrypted_secret, config FROM external_game_providers WHERE slug = 'pascal-games'`
        : `SELECT tenant_id, base_url, encrypted_secret, config FROM external_game_providers WHERE slug = 'pascal-games' AND tenant_id = $1`,
      !(process.env.BC_GAMES_TENANT ?? '').trim()
        ? []
        : [(process.env.BC_GAMES_TENANT as string).trim()]
    );
    if (tmplQ.rows.length === 0) {
      throw new Error('pascal-games provider not found — run seed-betconstruct.ts first.');
    }

    for (const tmpl of tmplQ.rows) {
      // 1) Ensure a provider row per studio (same secret + config as pascal-games).
      const providerIdBySlug = new Map<string, string>();
      for (const studio of STUDIOS) {
        const r = await client.query<{ id: string }>(
          `INSERT INTO external_game_providers
             (tenant_id, name, slug, base_url, auth_method, encrypted_secret, sandbox, status, config)
           VALUES ($1, $2, $3, $4, 'none', $5, false, 'Active', $6::jsonb)
           ON CONFLICT (tenant_id, slug)
           DO UPDATE SET name = EXCLUDED.name, base_url = EXCLUDED.base_url,
                         encrypted_secret = EXCLUDED.encrypted_secret,
                         status = 'Active', config = EXCLUDED.config, updated_at = now()
           RETURNING id`,
          [tmpl.tenant_id, studio.name, studio.slug, tmpl.base_url, tmpl.encrypted_secret, JSON.stringify(tmpl.config)]
        );
        providerIdBySlug.set(studio.slug, r.rows[0].id);
      }

      // All BetConstruct providers for this tenant (for de-duping moved games).
      const bcIdsQ = await client.query<{ id: string }>(
        `SELECT id FROM external_game_providers WHERE tenant_id = $1 AND config->>'kind' = 'betconstruct'`,
        [tmpl.tenant_id]
      );
      const bcIds = bcIdsQ.rows.map((r) => r.id);

      // 2) Upsert each studio's games under its own provider, then remove those
      //    game ids from any OTHER BetConstruct provider (fixes the earlier
      //    state where everything lived under pascal-games).
      for (const studio of STUDIOS) {
        const providerId = providerIdBySlug.get(studio.slug)!;
        for (const g of studio.games) {
          await client.query(
            `INSERT INTO external_game_provider_games
               (provider_id, game_id, name, thumbnail_url, enabled)
             VALUES ($1, $2, $3, NULL, true)
             ON CONFLICT (provider_id, game_id)
             DO UPDATE SET name = EXCLUDED.name, enabled = true`,
            [providerId, g.id, g.name]
          );
        }
        await client.query(
          `DELETE FROM external_game_provider_games
            WHERE provider_id = ANY($1) AND provider_id <> $2 AND game_id = ANY($3)`,
          [bcIds, providerId, studio.games.map((g) => g.id)]
        );
      }

      // 3) Report per-studio counts.
      for (const studio of STUDIOS) {
        const providerId = providerIdBySlug.get(studio.slug)!;
        const c = await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM external_game_provider_games WHERE provider_id = $1 AND enabled = true`,
          [providerId]
        );
        console.log(`tenant ${tmpl.tenant_id}: ${studio.name} (${studio.slug}) -> ${c.rows[0].n} enabled`);
      }
    }
  });
  process.exit(0);
}

main().catch((err) => {
  console.error('seed-betconstruct-games failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
