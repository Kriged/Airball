/**
 * Tactical football formation templates, dynamic parser, and starter-to-slot
 * placement engine for rendering Starting XI lineups on a football pitch.
 *
 * Placement priority:
 * 1. API-Sports explicit `grid` coordinates (`"row:col"`)
 * 2. Provider `formationPlace` (`1..11`) verified against real ESPN feed schemas
 * 3. Exact tactical position + side + group matching (mock & fallback feeds)
 */

function slot(key, label, group, exact, x, y, side = 'C', fp = null) {
  return { key, label, group, exact, x, y, side, fp };
}

// `fp` values match verified ESPN/Opta formationPlace assignments observed on live feeds.
const FORMATION_TEMPLATES = {
  '4-3-3': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LB', 'LB', 'DEF', ['LB', 'LWB', 'DL', 'LD'], 15, 71, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 38, 74, 'L', 6),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 62, 74, 'R', 5),
    slot('RB', 'RB', 'DEF', ['RB', 'RWB', 'DR', 'RD'], 85, 71, 'R', 2),
    slot('LCM', 'CM', 'MID', ['LCM', 'CM', 'LM', 'M'], 24, 48, 'L', 8),
    slot('CM', 'CDM', 'MID', ['CDM', 'DM', 'CM', 'M', 'SW'], 50, 52, 'C', 4),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'RM', 'M'], 76, 48, 'R', 7),
    slot('LW', 'LW', 'FWD', ['LW', 'LF', 'AML', 'LAM'], 20, 22, 'L', 11),
    slot('ST', 'ST', 'FWD', ['ST', 'CF', 'LS', 'RS', 'F', 'FW'], 50, 16, 'C', 9),
    slot('RW', 'RW', 'FWD', ['RW', 'RF', 'AMR', 'RAM'], 80, 22, 'R', 10),
  ],
  '4-4-2': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LB', 'LB', 'DEF', ['LB', 'LWB', 'DL', 'LD'], 15, 72, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 38, 75, 'L', 6),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 62, 75, 'R', 5),
    slot('RB', 'RB', 'DEF', ['RB', 'RWB', 'DR', 'RD'], 85, 72, 'R', 2),
    slot('LM', 'LM', 'MID', ['LM', 'LW', 'ML', 'AML', 'LAM'], 15, 47, 'L', 11),
    slot('LCM', 'CM', 'MID', ['CDM', 'DM', 'LCM', 'CM', 'M'], 38, 50, 'L', 8),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'CDM', 'DM', 'CAM', 'M'], 62, 50, 'R', 4),
    slot('RM', 'RM', 'MID', ['RM', 'RW', 'MR', 'AMR', 'RAM'], 85, 47, 'R', 7),
    slot('LS', 'ST', 'FWD', ['ST', 'CF', 'LS', 'LF', 'F', 'FW'], 36, 19, 'L', 9),
    slot('RS', 'ST', 'FWD', ['ST', 'CF', 'RS', 'RF', 'F', 'FW'], 64, 19, 'R', 10),
  ],
  '4-2-3-1': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LB', 'LB', 'DEF', ['LB', 'LWB', 'DL', 'LD'], 15, 73, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 38, 76, 'L', 6),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 62, 76, 'R', 5),
    slot('RB', 'RB', 'DEF', ['RB', 'RWB', 'DR', 'RD'], 85, 73, 'R', 2),
    slot('LDM', 'CDM', 'MID', ['CDM', 'DM', 'LDM', 'LCM', 'CM', 'LM', 'M'], 36, 56, 'L', 4),
    slot('RDM', 'CDM', 'MID', ['CDM', 'DM', 'RDM', 'RCM', 'CM', 'RM', 'M'], 64, 56, 'R', 8),
    slot('LAM', 'LW', 'MID', ['LAM', 'AML', 'LW', 'LF'], 20, 35, 'L', 11),
    slot('CAM', 'CAM', 'MID', ['CAM', 'AM', 'CM'], 50, 36, 'C', 10),
    slot('RAM', 'RW', 'MID', ['RAM', 'AMR', 'RW', 'RF'], 80, 35, 'R', 7),
    slot('ST', 'ST', 'FWD', ['ST', 'CF', 'F', 'FW'], 50, 16, 'C', 9),
  ],
  '4-1-4-1': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LB', 'LB', 'DEF', ['LB', 'LWB', 'DL', 'LD'], 15, 73, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 38, 76, 'L', 6),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 62, 76, 'R', 5),
    slot('RB', 'RB', 'DEF', ['RB', 'RWB', 'DR', 'RD'], 85, 73, 'R', 2),
    slot('CDM', 'CDM', 'MID', ['CDM', 'DM', 'CM', 'SW', 'M'], 50, 57, 'C', 4),
    slot('LM', 'LM', 'MID', ['LM', 'LW', 'ML', 'AML', 'LAM'], 15, 38, 'L', 11),
    slot('LCM', 'CM', 'MID', ['LCM', 'CM', 'CAM', 'M'], 38, 40, 'L', 8),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'CAM', 'M'], 62, 40, 'R', 10),
    slot('RM', 'RM', 'MID', ['RM', 'RW', 'MR', 'AMR', 'RAM'], 85, 38, 'R', 7),
    slot('ST', 'ST', 'FWD', ['ST', 'CF', 'F', 'FW'], 50, 16, 'C', 9),
  ],
  '4-3-1-2': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LB', 'LB', 'DEF', ['LB', 'LWB', 'DL', 'LD'], 15, 73, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 38, 76, 'L', 6),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 62, 76, 'R', 5),
    slot('RB', 'RB', 'DEF', ['RB', 'RWB', 'DR', 'RD'], 85, 73, 'R', 2),
    slot('LCM', 'CM', 'MID', ['LCM', 'CM', 'LM', 'M'], 24, 54, 'L', 8),
    slot('CM', 'CDM', 'MID', ['CDM', 'DM', 'CM', 'SW', 'M'], 50, 57, 'C', 4),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'RM', 'M'], 76, 54, 'R', 7),
    slot('CAM', 'CAM', 'MID', ['CAM', 'AM', 'CM'], 50, 35, 'C', 10),
    slot('LS', 'ST', 'FWD', ['ST', 'CF', 'LS', 'LF', 'F', 'FW'], 35, 17, 'L', 11),
    slot('RS', 'ST', 'FWD', ['ST', 'CF', 'RS', 'RF', 'F', 'FW'], 65, 17, 'R', 9),
  ],
  '4-4-1-1': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LB', 'LB', 'DEF', ['LB', 'LWB', 'DL', 'LD'], 15, 73, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 38, 76, 'L', 6),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 62, 76, 'R', 5),
    slot('RB', 'RB', 'DEF', ['RB', 'RWB', 'DR', 'RD'], 85, 73, 'R', 2),
    slot('LM', 'LM', 'MID', ['LM', 'LW', 'ML', 'AML', 'LAM'], 15, 52, 'L', 11),
    slot('LCM', 'CM', 'MID', ['CDM', 'DM', 'LCM', 'CM', 'M'], 38, 54, 'L', 8),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'CDM', 'DM', 'M'], 62, 54, 'R', 4),
    slot('RM', 'RM', 'MID', ['RM', 'RW', 'MR', 'AMR', 'RAM'], 85, 52, 'R', 7),
    slot('CAM', 'CAM', 'MID', ['CAM', 'AM', 'CF', 'SS'], 50, 33, 'C', 10),
    slot('ST', 'ST', 'FWD', ['ST', 'CF', 'F', 'FW'], 50, 16, 'C', 9),
  ],
  '4-5-1': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LB', 'LB', 'DEF', ['LB', 'LWB', 'DL', 'LD'], 15, 72, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 38, 75, 'L', 6),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 62, 75, 'R', 5),
    slot('RB', 'RB', 'DEF', ['RB', 'RWB', 'DR', 'RD'], 85, 72, 'R', 2),
    slot('LM', 'LM', 'MID', ['LM', 'LW', 'ML', 'AML', 'LAM'], 11, 45, 'L', 11),
    slot('LCM', 'CM', 'MID', ['LCM', 'CM', 'M'], 30, 49, 'L', 8),
    slot('CM', 'CAM', 'MID', ['CAM', 'AM', 'CDM', 'DM', 'CM', 'M'], 50, 46, 'C', 10),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'M'], 70, 49, 'R', 4),
    slot('RM', 'RM', 'MID', ['RM', 'RW', 'MR', 'AMR', 'RAM'], 89, 45, 'R', 7),
    slot('ST', 'ST', 'FWD', ['ST', 'CF', 'F', 'FW'], 50, 17, 'C', 9),
  ],
  '4-1-2-1-2': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LB', 'LB', 'DEF', ['LB', 'LWB', 'DL', 'LD'], 15, 74, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 38, 76, 'L', 6),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 62, 76, 'R', 5),
    slot('RB', 'RB', 'DEF', ['RB', 'RWB', 'DR', 'RD'], 85, 74, 'R', 2),
    slot('CDM', 'CDM', 'MID', ['CDM', 'DM', 'CM', 'SW', 'M'], 50, 58, 'C', 4),
    slot('LCM', 'CM', 'MID', ['LCM', 'LM', 'CM', 'M'], 28, 45, 'L', 8),
    slot('RCM', 'CM', 'MID', ['RCM', 'RM', 'CM', 'M'], 72, 45, 'R', 7),
    slot('CAM', 'CAM', 'MID', ['CAM', 'AM', 'CM'], 50, 32, 'C', 10),
    slot('LS', 'ST', 'FWD', ['ST', 'CF', 'LS', 'LF', 'F', 'FW'], 35, 16, 'L', 11),
    slot('RS', 'ST', 'FWD', ['ST', 'CF', 'RS', 'RF', 'F', 'FW'], 65, 16, 'R', 9),
  ],
  '4-2-2-2': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LB', 'LB', 'DEF', ['LB', 'LWB', 'DL', 'LD'], 15, 74, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 38, 76, 'L', 6),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 62, 76, 'R', 5),
    slot('RB', 'RB', 'DEF', ['RB', 'RWB', 'DR', 'RD'], 85, 74, 'R', 2),
    slot('LDM', 'CDM', 'MID', ['CDM', 'DM', 'LCM', 'CM', 'M'], 35, 56, 'L', 4),
    slot('RDM', 'CDM', 'MID', ['CDM', 'DM', 'RCM', 'CM', 'M'], 65, 56, 'R', 8),
    slot('LAM', 'CAM', 'MID', ['LAM', 'AML', 'LM', 'LW'], 24, 36, 'L', 11),
    slot('RAM', 'CAM', 'MID', ['RAM', 'AMR', 'RM', 'RW'], 76, 36, 'R', 7),
    slot('LS', 'ST', 'FWD', ['ST', 'CF', 'LS', 'LF', 'F', 'FW'], 36, 17, 'L', 9),
    slot('RS', 'ST', 'FWD', ['ST', 'CF', 'RS', 'RF', 'F', 'FW'], 64, 17, 'R', 10),
  ],
  '4-3-2-1': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LB', 'LB', 'DEF', ['LB', 'LWB', 'DL', 'LD'], 15, 74, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 38, 76, 'L', 6),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 62, 76, 'R', 5),
    slot('RB', 'RB', 'DEF', ['RB', 'RWB', 'DR', 'RD'], 85, 74, 'R', 2),
    slot('LCM', 'CM', 'MID', ['LCM', 'CM', 'LM', 'M'], 24, 54, 'L', 8),
    slot('CM', 'CDM', 'MID', ['CDM', 'DM', 'CM', 'SW', 'M'], 50, 56, 'C', 4),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'RM', 'M'], 76, 54, 'R', 7),
    slot('LAM', 'CAM', 'MID', ['LAM', 'AML', 'LW', 'LF'], 33, 35, 'L', 11),
    slot('RAM', 'CAM', 'MID', ['RAM', 'AMR', 'RW', 'RF'], 67, 35, 'R', 10),
    slot('ST', 'ST', 'FWD', ['ST', 'CF', 'F', 'FW'], 50, 16, 'C', 9),
  ],
  '3-4-3': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'LB', 'D'], 24, 73, 'L', 4),
    slot('CB', 'CB', 'DEF', ['CB', 'CD', 'DC', 'D'], 50, 75, 'C', 5),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'RB', 'D'], 76, 73, 'R', 6),
    slot('LWB', 'LWB', 'MID', ['LWB', 'LB', 'LM', 'WB', 'ML'], 14, 48, 'L', 3),
    slot('LCM', 'CM', 'MID', ['CDM', 'DM', 'LCM', 'CM', 'M'], 38, 51, 'L', 8),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'CDM', 'DM', 'M'], 62, 51, 'R', 7),
    slot('RWB', 'RWB', 'MID', ['RWB', 'RB', 'RM', 'WB', 'MR'], 86, 48, 'R', 2),
    slot('LW', 'LW', 'FWD', ['LW', 'LF', 'AML', 'LAM', 'CF'], 20, 21, 'L', 11),
    slot('ST', 'ST', 'FWD', ['ST', 'CF', 'F', 'FW'], 50, 16, 'C', 9),
    slot('RW', 'RW', 'FWD', ['RW', 'RF', 'AMR', 'RAM', 'CF'], 80, 21, 'R', 10),
  ],
  '3-5-2': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'LB', 'D'], 24, 73, 'L', 4),
    slot('CB', 'CB', 'DEF', ['CB', 'CD', 'DC', 'D'], 50, 75, 'C', 5),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'RB', 'D'], 76, 73, 'R', 6),
    slot('LWB', 'LWB', 'MID', ['LWB', 'LB', 'LM', 'WB', 'ML'], 12, 46, 'L', 3),
    slot('LCM', 'CM', 'MID', ['LCM', 'CM', 'M'], 31, 50, 'L', 8),
    slot('CAM', 'CAM', 'MID', ['CAM', 'AM', 'CDM', 'DM', 'CM', 'M'], 50, 46, 'C', 11),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'M'], 69, 50, 'R', 7),
    slot('RWB', 'RWB', 'MID', ['RWB', 'RB', 'RM', 'WB', 'MR'], 88, 46, 'R', 2),
    slot('LS', 'ST', 'FWD', ['ST', 'CF', 'LS', 'LF', 'F', 'FW'], 36, 18, 'L', 9),
    slot('RS', 'ST', 'FWD', ['ST', 'CF', 'RS', 'RF', 'F', 'FW'], 64, 18, 'R', 10),
  ],
  '3-1-4-2': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'D'], 24, 75, 'L', 6),
    slot('CB', 'CB', 'DEF', ['CB', 'CD', 'DC', 'D'], 50, 77, 'C', 4),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'D'], 76, 75, 'R', 5),
    slot('CDM', 'CDM', 'MID', ['CDM', 'DM', 'SW', 'CM', 'M'], 50, 58, 'C', 8),
    slot('LWB', 'LWB', 'MID', ['LWB', 'LB', 'LM', 'WB', 'ML'], 13, 41, 'L', 3),
    slot('LCM', 'CM', 'MID', ['LCM', 'CM', 'M'], 37, 42, 'L', 11),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'M'], 63, 42, 'R', 7),
    slot('RWB', 'RWB', 'MID', ['RWB', 'RB', 'RM', 'WB', 'MR'], 87, 41, 'R', 2),
    slot('LS', 'ST', 'FWD', ['ST', 'CF', 'LS', 'LF', 'F', 'FW'], 36, 17, 'L', 10),
    slot('RS', 'ST', 'FWD', ['ST', 'CF', 'RS', 'RF', 'F', 'FW'], 64, 17, 'R', 9),
  ],
  '3-4-2-1': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'LB', 'D'], 24, 74, 'L', 4),
    slot('CB', 'CB', 'DEF', ['CB', 'CD', 'DC', 'D'], 50, 76, 'C', 5),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'RB', 'D'], 76, 74, 'R', 6),
    slot('LWB', 'LWB', 'MID', ['LWB', 'LB', 'LM', 'WB', 'ML'], 14, 53, 'L', 3),
    slot('LCM', 'CM', 'MID', ['CDM', 'DM', 'LCM', 'CM', 'M'], 38, 55, 'L', 8),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'CDM', 'DM', 'M'], 62, 55, 'R', 7),
    slot('RWB', 'RWB', 'MID', ['RWB', 'RB', 'RM', 'WB', 'MR'], 86, 53, 'R', 2),
    slot('LAM', 'CAM', 'MID', ['LAM', 'AML', 'LW', 'LF', 'CF'], 32, 34, 'L', 11),
    slot('RAM', 'CAM', 'MID', ['RAM', 'AMR', 'RW', 'RF', 'CF'], 68, 34, 'R', 10),
    slot('ST', 'ST', 'FWD', ['ST', 'CF', 'F', 'FW'], 50, 16, 'C', 9),
  ],
  '3-4-1-2': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'LB', 'D'], 24, 74, 'L', 4),
    slot('CB', 'CB', 'DEF', ['CB', 'CD', 'DC', 'D'], 50, 76, 'C', 5),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'RB', 'D'], 76, 74, 'R', 6),
    slot('LWB', 'LWB', 'MID', ['LWB', 'LB', 'LM', 'WB', 'ML'], 14, 53, 'L', 3),
    slot('LCM', 'CM', 'MID', ['CDM', 'DM', 'LCM', 'CM', 'M'], 38, 55, 'L', 8),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'CDM', 'DM', 'M'], 62, 55, 'R', 7),
    slot('RWB', 'RWB', 'MID', ['RWB', 'RB', 'RM', 'WB', 'MR'], 86, 53, 'R', 2),
    slot('CAM', 'CAM', 'MID', ['CAM', 'AM', 'CM'], 50, 35, 'C', 10),
    slot('LS', 'ST', 'FWD', ['ST', 'CF', 'LS', 'LF', 'F', 'FW'], 35, 17, 'L', 11),
    slot('RS', 'ST', 'FWD', ['ST', 'CF', 'RS', 'RF', 'F', 'FW'], 65, 17, 'R', 9),
  ],
  '5-3-2': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LWB', 'LWB', 'DEF', ['LWB', 'LB', 'DL', 'LD', 'WB'], 11, 69, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 30, 74, 'L', 4),
    slot('CB', 'CB', 'DEF', ['CB', 'CD', 'DC', 'D'], 50, 76, 'C', 5),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 70, 74, 'R', 6),
    slot('RWB', 'RWB', 'DEF', ['RWB', 'RB', 'DR', 'RD', 'WB'], 89, 69, 'R', 2),
    slot('LCM', 'CM', 'MID', ['LCM', 'CM', 'LM', 'M'], 26, 46, 'L', 8),
    slot('CM', 'CDM', 'MID', ['CDM', 'DM', 'CM', 'SW', 'M'], 50, 49, 'C', 11),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'RM', 'M'], 74, 46, 'R', 7),
    slot('LS', 'ST', 'FWD', ['ST', 'CF', 'LS', 'LF', 'F', 'FW'], 36, 19, 'L', 9),
    slot('RS', 'ST', 'FWD', ['ST', 'CF', 'RS', 'RF', 'F', 'FW'], 64, 19, 'R', 10),
  ],
  '5-4-1': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LWB', 'LWB', 'DEF', ['LWB', 'LB', 'DL', 'LD', 'WB'], 11, 69, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 30, 74, 'L', 4),
    slot('CB', 'CB', 'DEF', ['CB', 'CD', 'DC', 'D'], 50, 76, 'C', 5),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 70, 74, 'R', 6),
    slot('RWB', 'RWB', 'DEF', ['RWB', 'RB', 'DR', 'RD', 'WB'], 89, 69, 'R', 2),
    slot('LM', 'LM', 'MID', ['LM', 'LW', 'ML', 'AML', 'LAM'], 15, 45, 'L', 11),
    slot('LCM', 'CM', 'MID', ['CDM', 'DM', 'LCM', 'CM', 'M'], 38, 48, 'L', 8),
    slot('RCM', 'CM', 'MID', ['RCM', 'CM', 'CDM', 'DM', 'M'], 62, 48, 'R', 7),
    slot('RM', 'RM', 'MID', ['RM', 'RW', 'MR', 'AMR', 'RAM'], 85, 45, 'R', 10),
    slot('ST', 'ST', 'FWD', ['ST', 'CF', 'F', 'FW'], 50, 17, 'C', 9),
  ],
  '5-2-3': [
    slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1),
    slot('LWB', 'LWB', 'DEF', ['LWB', 'LB', 'DL', 'LD', 'WB'], 11, 70, 'L', 3),
    slot('LCB', 'CB', 'DEF', ['CB', 'CD', 'LCB', 'DC', 'D'], 30, 74, 'L', 4),
    slot('CB', 'CB', 'DEF', ['CB', 'CD', 'DC', 'D'], 50, 76, 'C', 5),
    slot('RCB', 'CB', 'DEF', ['CB', 'CD', 'RCB', 'DC', 'D'], 70, 74, 'R', 6),
    slot('RWB', 'RWB', 'DEF', ['RWB', 'RB', 'DR', 'RD', 'WB'], 89, 70, 'R', 2),
    slot('LCM', 'CM', 'MID', ['CDM', 'DM', 'LCM', 'CM', 'M'], 36, 48, 'L', 8),
    slot('RCM', 'CM', 'MID', ['CDM', 'DM', 'RCM', 'CM', 'M'], 64, 48, 'R', 7),
    slot('LW', 'LW', 'FWD', ['LW', 'LF', 'AML', 'LAM'], 20, 21, 'L', 11),
    slot('ST', 'ST', 'FWD', ['ST', 'CF', 'F', 'FW'], 50, 16, 'C', 9),
    slot('RW', 'RW', 'FWD', ['RW', 'RF', 'AMR', 'RAM'], 80, 21, 'R', 10),
  ],
};

export function normalizeFormationKey(rawFormation) {
  const cleaned = String(rawFormation || '')
    .trim()
    .replace(/[–—/]/g, '-')
    .replace(/\s+/g, '');
  if (!cleaned) return '';
  const parts = cleaned.split('-').filter(Boolean);
  if (parts.length < 2) return '';
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n <= 0 || n > 6)) return '';
  const sum = nums.reduce((acc, n) => acc + n, 0);
  if (sum < 4 || sum > 10) return '';
  return nums.join('-');
}

export function classifyDetailedPosition(player) {
  const rawDetailed = String(
    player?.detailedPosition || player?.detailedPos || player?.pos || player?.position || '',
  )
    .toUpperCase()
    .trim();
  const rawBase = String(player?.position || player?.pos || '').toUpperCase().trim();

  // Extract optional ESPN-style side suffix: e.g. "CD-L" -> base "CD", side "L"
  let side = 'C';
  let token = rawDetailed || rawBase;
  const sideMatch = token.match(/^([A-Z]+)-([LRC])$/);
  if (sideMatch) {
    token = sideMatch[1];
    side = sideMatch[2];
  } else if (/^(LB|LWB|DL|LD|LCB|LM|ML|LW|LF|AML|LDM|LCM|LAM|LS)$/.test(token)) {
    side = 'L';
  } else if (/^(RB|RWB|DR|RD|RCB|RM|MR|RW|RF|AMR|RDM|RCM|RAM|RS)$/.test(token)) {
    side = 'R';
  }

  // Keep side-qualified AM/CF distinct so AM-L / AM-R never collapse into central CAM.
  let canonical;
  if (token === 'AM') {
    canonical = side === 'L' ? 'LAM' : side === 'R' ? 'RAM' : 'CAM';
  } else if (token === 'CD' || token === 'DC') {
    canonical = side === 'L' ? 'LCB' : side === 'R' ? 'RCB' : 'CB';
  } else if (token === 'CM') {
    canonical = side === 'L' ? 'LCM' : side === 'R' ? 'RCM' : 'CM';
  } else {
    const aliasMap = {
      GOALKEEPER: 'GK',
      G: 'GK',
      DEFENDER: 'D',
      DEF: 'D',
      DF: 'D',
      MIDFIELDER: 'M',
      MID: 'M',
      MF: 'M',
      DM: 'CDM',
      SW: 'CDM',
      FORWARD: 'F',
      FWD: 'F',
      FW: 'F',
      STRIKER: 'ST',
      ATTACKER: 'ST',
      SS: 'CF',
    };
    canonical = aliasMap[token] || token;
  }

  let group = 'MID';
  if (['GK'].includes(canonical) || ['GK', 'G'].includes(rawBase)) {
    group = 'GK';
  } else if (
    ['CB', 'LCB', 'RCB', 'LB', 'RB', 'LWB', 'RWB', 'WB', 'DL', 'DR', 'LD', 'RD', 'D'].includes(canonical) ||
    ['DEF', 'D', 'DF'].includes(rawBase)
  ) {
    group = 'DEF';
  } else if (
    ['ST', 'CF', 'LS', 'RS', 'LF', 'RF', 'LW', 'RW', 'AML', 'AMR', 'F'].includes(canonical) ||
    ['FWD', 'F', 'FW'].includes(rawBase)
  ) {
    group = 'FWD';
  }

  return { token: canonical, rawToken: token, group, side };
}

export function inferFormation(starters = []) {
  const outfield = (Array.isArray(starters) ? starters : []).filter(
    (p) => classifyDetailedPosition(p).group !== 'GK',
  );
  if (outfield.length === 0) return '4-3-3';

  let def = 0;
  let mid = 0;
  let fwd = 0;
  for (const p of outfield) {
    const g = classifyDetailedPosition(p).group;
    if (g === 'DEF') def += 1;
    else if (g === 'FWD') fwd += 1;
    else mid += 1;
  }

  if (outfield.length === 10 && def > 0 && mid > 0 && fwd > 0) {
    const inferred = `${def}-${mid}-${fwd}`;
    if (FORMATION_TEMPLATES[inferred] || def <= 5) return inferred;
  }

  return '4-3-3';
}

function getRowXPositions(count) {
  if (count <= 1) return [50];
  if (count === 2) return [36, 64];
  if (count === 3) return [22, 50, 78];
  if (count === 4) return [15, 38, 62, 85];
  if (count === 5) return [11, 30, 50, 70, 89];
  const step = 76 / (count - 1);
  return Array.from({ length: count }, (_, i) => Math.round(12 + i * step));
}

function buildDynamicSlots(formationKey) {
  const lines = formationKey.split('-').map(Number);
  const slots = [slot('GK', 'GK', 'GK', ['GK', 'G'], 50, 88, 'C', 1)];
  const rowCount = lines.length;

  lines.forEach((count, rowIdx) => {
    const progress = rowCount === 1 ? 0.5 : rowIdx / (rowCount - 1);
    const yBase = Math.round(74 - progress * 57);
    const xs = getRowXPositions(count);

    let group = 'MID';
    if (rowIdx === 0) group = 'DEF';
    else if (rowIdx === rowCount - 1) group = 'FWD';

    xs.forEach((x, colIdx) => {
      const isLeft = count > 1 && colIdx === 0;
      const isRight = count > 1 && colIdx === count - 1;
      const side = isLeft ? 'L' : isRight ? 'R' : 'C';
      const arcOffset = count >= 3 && (isLeft || isRight) ? -3 : 0;
      let label = 'CM';
      let exact = ['CM', 'M'];
      if (group === 'DEF') {
        if (isLeft && count >= 4) {
          label = count === 5 ? 'LWB' : 'LB';
          exact = ['LB', 'LWB', 'DL', 'LD'];
        } else if (isRight && count >= 4) {
          label = count === 5 ? 'RWB' : 'RB';
          exact = ['RB', 'RWB', 'DR', 'RD'];
        } else {
          label = 'CB';
          exact = ['CB', 'CD', 'LCB', 'RCB', 'D'];
        }
      } else if (group === 'FWD') {
        if (isLeft && count >= 3) {
          label = 'LW';
          exact = ['LW', 'LF', 'AML', 'LAM'];
        } else if (isRight && count >= 3) {
          label = 'RW';
          exact = ['RW', 'RF', 'AMR', 'RAM'];
        } else {
          label = 'ST';
          exact = ['ST', 'CF', 'LS', 'RS', 'F', 'FW'];
        }
      } else if (rowIdx === 1 && rowCount >= 4) {
        label = 'CDM';
        exact = ['CDM', 'DM', 'SW', 'CM', 'M'];
      } else if (rowIdx === rowCount - 2 && rowCount >= 4) {
        if (isLeft && count >= 3) {
          label = 'LM';
          exact = ['LM', 'LW', 'AML', 'LAM'];
        } else if (isRight && count >= 3) {
          label = 'RM';
          exact = ['RM', 'RW', 'AMR', 'RAM'];
        } else {
          label = 'CAM';
          exact = ['CAM', 'AM', 'CM'];
        }
      } else if (isLeft && count >= 4) {
        label = 'LM';
        exact = ['LM', 'LW', 'LWB', 'ML'];
      } else if (isRight && count >= 4) {
        label = 'RM';
        exact = ['RM', 'RW', 'RWB', 'MR'];
      }

      slots.push(
        slot(`R${rowIdx}C${colIdx}`, label, group, exact, x, Math.max(14, Math.min(82, yBase + arcOffset)), side),
      );
    });
  });

  return slots;
}

export function getFormationSlots(rawFormation, starters = []) {
  const key = normalizeFormationKey(rawFormation) || inferFormation(starters);
  return {
    formation: key,
    slots: FORMATION_TEMPLATES[key] || buildDynamicSlots(key),
  };
}

function parseGridCoord(rawGrid) {
  const match = String(rawGrid || '').trim().match(/^(\d+)\s*:\s*(\d+)$/);
  if (!match) return null;
  const row = Number(match[1]);
  const col = Number(match[2]);
  if (!Number.isFinite(row) || !Number.isFinite(col) || row < 1 || col < 1) return null;
  return { row, col };
}

function getFormationPlaceNumber(player) {
  const raw = player?.formationPlace ?? player?.formation_place;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 1 && num <= 11 ? num : null;
}

function formatShortPosLabel(player, fallbackLabel = 'MID') {
  const { rawToken, group } = classifyDetailedPosition(player);
  if (rawToken && !['D', 'M', 'F', 'DEF', 'MID', 'FWD', 'SUB'].includes(rawToken)) {
    if (rawToken === 'DM') return 'CDM';
    if (rawToken === 'AM') return 'CAM';
    if (rawToken === 'CD') return 'CB';
    if (rawToken === 'G') return 'GK';
    return rawToken.slice(0, 3);
  }
  if (fallbackLabel) return fallbackLabel;
  return group;
}

function assignByGrid(starters) {
  const rowsMap = new Map();
  const withoutGrid = [];

  starters.forEach((player, idx) => {
    const coord = parseGridCoord(player?.grid);
    if (!coord) {
      withoutGrid.push({ player, idx });
      return;
    }
    if (!rowsMap.has(coord.row)) rowsMap.set(coord.row, []);
    rowsMap.get(coord.row).push({ player, idx, col: coord.col });
  });

  const sortedRows = Array.from(rowsMap.keys()).sort((a, b) => a - b);
  const placements = [];

  sortedRows.forEach((rowNum, rIdx) => {
    const entries = rowsMap.get(rowNum).sort((a, b) => a.col - b.col);
    const xs = getRowXPositions(entries.length);
    const y =
      sortedRows.length === 1
        ? 50
        : rIdx === 0
          ? 88
          : Math.round(74 - ((rIdx - 1) / Math.max(1, sortedRows.length - 2)) * 57);

    entries.forEach((entry, cIdx) => {
      const arcOffset = rIdx > 0 && entries.length >= 3 && (cIdx === 0 || cIdx === entries.length - 1) ? -3 : 0;
      const fallbackLabel = rIdx === 0 ? 'GK' : rIdx === sortedRows.length - 1 ? 'ST' : rIdx === 1 ? 'CB' : 'CM';
      placements.push({
        key: `grid-${rowNum}-${entry.col}-${entry.idx}`,
        player: entry.player,
        x: xs[cIdx],
        y: sortedRows.length > 1 && rIdx === 0 ? 88 : Math.max(14, Math.min(82, y + arcOffset)),
        posLabel: formatShortPosLabel(entry.player, fallbackLabel),
      });
    });
  });

  withoutGrid.forEach((entry, i) => {
    placements.push({
      key: `nogrid-${entry.idx}`,
      player: entry.player,
      x: 15 + ((i * 22) % 70),
      y: 50,
      posLabel: formatShortPosLabel(entry.player, ''),
    });
  });

  return placements;
}

/**
 * Place a team's starting lineup on a tactical football pitch.
 * Returns `{ formation, nodes }` where each node is:
 * `{ key, player, x, y, posLabel }`.
 */
export function layoutLineupOnPitch(starters = [], rawFormation = '') {
  const list = Array.isArray(starters) ? starters.filter(Boolean) : [];
  if (list.length === 0) {
    return {
      formation: normalizeFormationKey(rawFormation) || '',
      nodes: [],
    };
  }

  // Priority 1: API-Sports explicit grid coordinates (row:col)
  const gridCount = list.filter((p) => parseGridCoord(p?.grid) !== null).length;
  if (gridCount >= Math.ceil(list.length * 0.6)) {
    const inferredKey = normalizeFormationKey(rawFormation) || inferFormation(list);
    return {
      formation: inferredKey,
      nodes: assignByGrid(list),
    };
  }

  const { formation, slots } = getFormationSlots(rawFormation, list);
  const items = list.map((player, idx) => ({
    player,
    idx,
    info: classifyDetailedPosition(player),
    fp: getFormationPlaceNumber(player),
  }));

  // Priority 2: Direct ESPN/Opta formationPlace mapping when slots define `fp`
  const slotByFp = new Map();
  for (const s of slots) {
    if (s.fp !== null) slotByFp.set(s.fp, s);
  }
  const fpValues = items.map((i) => i.fp).filter((v) => v !== null);
  const uniqueFpCount = new Set(fpValues).size;
  const canUseFp =
    slotByFp.size === slots.length &&
    fpValues.length >= Math.min(list.length, 6) &&
    uniqueFpCount === fpValues.length;

  const used = new Set();
  const assigned = new Map();

  if (canUseFp) {
    for (const item of items) {
      if (item.fp !== null && slotByFp.has(item.fp)) {
        const s = slotByFp.get(item.fp);
        if (!assigned.has(s.key)) {
          assigned.set(s.key, item);
          used.add(item.idx);
        }
      }
    }
  }

  // Priority 3: Tactical position + side + group matching for any remaining starters
  const ordered = [...items].sort((a, b) => {
    const afp = a.fp ?? Number.MAX_SAFE_INTEGER;
    const bfp = b.fp ?? Number.MAX_SAFE_INTEGER;
    if (afp !== bfp) return afp - bfp;
    return a.idx - b.idx;
  });

  const matchesExact = (slotItem, pInfo, strictSide) => {
    const exactHit = slotItem.exact.includes(pInfo.token);
    if (!exactHit) return false;
    if (!strictSide) return true;
    return slotItem.side === pInfo.side;
  };

  // Pass 1: exact canonical token AND exact side match (e.g. AM-L -> LAM, AM -> CAM, AM-R -> RAM)
  for (const s of slots) {
    if (assigned.has(s.key)) continue;
    const hit = ordered.find((item) => !used.has(item.idx) && matchesExact(s, item.info, true));
    if (hit) {
      used.add(hit.idx);
      assigned.set(s.key, hit);
    }
  }

  // Pass 2: exact canonical token, allowing either side to be central
  for (const s of slots) {
    if (assigned.has(s.key)) continue;
    const hit = ordered.find(
      (item) =>
        !used.has(item.idx) &&
        matchesExact(s, item.info, false) &&
        (s.side === 'C' || item.info.side === 'C' || s.side === item.info.side),
    );
    if (hit) {
      used.add(hit.idx);
      assigned.set(s.key, hit);
    }
  }

  // Pass 3: exact canonical token ignoring side (e.g. CB/CM/ST pools)
  for (const s of slots) {
    if (assigned.has(s.key)) continue;
    const hit = ordered.find((item) => !used.has(item.idx) && matchesExact(s, item.info, false));
    if (hit) {
      used.add(hit.idx);
      assigned.set(s.key, hit);
    }
  }

  for (const s of slots) {
    if (assigned.has(s.key)) continue;
    const hitSameSide = ordered.find(
      (item) =>
        !used.has(item.idx) &&
        item.info.group === s.group &&
        (s.side === 'C' || item.info.side === 'C' || item.info.side === s.side),
    );
    const hitAny = hitSameSide || ordered.find((item) => !used.has(item.idx) && item.info.group === s.group);
    if (hitAny) {
      used.add(hitAny.idx);
      assigned.set(s.key, hitAny);
    }
  }

  for (const s of slots) {
    if (assigned.has(s.key)) continue;
    const hit = ordered.find((item) => !used.has(item.idx));
    if (hit) {
      used.add(hit.idx);
      assigned.set(s.key, hit);
    }
  }

  const nodes = [];
  for (const s of slots) {
    const hit = assigned.get(s.key);
    if (!hit) continue;
    nodes.push({
      key: s.key,
      player: hit.player,
      x: s.x,
      y: s.y,
      posLabel: s.label,
    });
  }

  const extras = ordered.filter((item) => !used.has(item.idx));
  extras.forEach((item, i) => {
    nodes.push({
      key: `extra-${item.idx}`,
      player: item.player,
      x: 16 + ((i * 22) % 68),
      y: 62,
      posLabel: formatShortPosLabel(item.player, ''),
    });
  });

  return { formation, nodes };
}
