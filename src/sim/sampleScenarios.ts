export interface SampleScenario {
  id: string;
  title: string;
  subtitle: string;
  filename: string;
  content: string;
}

export const SAMPLE_SCENARIOS: SampleScenario[] = [
  {
    id: 'alpine-conflict',
    title: 'Alpine Crossing & Avoidance',
    subtitle: '2 aircraft over Northern Italy & Alps executing heading + altitude resolution',
    filename: 'alpine_conflict_avoidance.scn',
    content: `00:00:00.00> DT 1.0
00:00:00.00> ASAS OFF
00:00:00.00> WIND 45.80,9.50,10000,260,15,28000,275,30
00:00:00.00> PAN 45.85 9.65
00:00:00.00> ZOOM 0.9
00:00:00.00> CRE ITA101 A320 45.55 9.10 42 22000 320
00:00:00.00> ADDWPT ITA101 46.15,10.20 26000
00:00:00.00> VS ITA101 1200
00:00:00.00> LNAV ITA101 ON
00:00:00.00> CRE DLH204 B738 46.12 9.15 135 24000 330
00:00:00.00> ADDWPT DLH204 45.55,10.22 24000
00:00:00.00> VS DLH204 0
00:00:00.00> LNAV DLH204 ON
00:00:45.00> HDG ITA101 82
00:00:45.00> ALT ITA101 26500 1800
00:00:50.00> HDG DLH204 162
00:00:50.00> ALT DLH204 22000 1400
00:01:45.00> LNAV ITA101 ON
00:01:55.00> LNAV DLH204 ON
00:02:15.00> ALT DLH204 24000 1200
00:04:00.00> HOLD
`,
  },
  {
    id: 'mediterranean-merge',
    title: 'Mediterranean Coastal Approach',
    subtitle: '2 jets descending & merging over the Tyrrhenian Sea toward Rome FCO',
    filename: 'mediterranean_approach.scn',
    content: `00:00:00.00> DT 1.0
00:00:00.00> ASAS OFF
00:00:00.00> WIND 41.80,12.10,5000,220,12,18000,245,25
00:00:00.00> PAN 41.78 11.90
00:00:00.00> ZOOM 0.9
00:00:00.00> CRE AZA412 A321 41.52 11.35 55 16000 280
00:00:00.00> ADDWPT AZA412 41.85,12.25 6000
00:00:00.00> VS AZA412 -1400
00:00:00.00> LNAV AZA412 ON
00:00:00.00> CRE AFR808 A20N 42.08 11.42 115 14500 270
00:00:00.00> ADDWPT AFR808 41.85,12.25 8000
00:00:00.00> VS AFR808 -1100
00:00:00.00> LNAV AFR808 ON
00:00:55.00> HDG AFR808 145
00:00:55.00> SPD AFR808 230
00:01:35.00> LNAV AFR808 ON
00:01:50.00> SPD AZA412 220
00:03:40.00> HOLD
`,
  },
  {
    id: 'head-on-collision',
    title: 'Head-On Collision Demo (No Avoidance)',
    subtitle: '2 jets converging head-on at FL240 — triggers mid-air collision stop & alert',
    filename: 'head_on_collision_demo.scn',
    content: `00:00:00.00> DT 1.0
00:00:00.00> ASAS OFF
00:00:00.00> PAN 45.80 9.60
00:00:00.00> ZOOM 0.9
00:00:00.00> CRE ITA901 A320 45.8000 9.4800 90 24000 320
00:00:00.00> ADDWPT ITA901 45.8000,9.7500 24000
00:00:00.00> VS ITA901 0
00:00:00.00> LNAV ITA901 ON
00:00:00.00> CRE DLH902 B738 45.8000 9.7200 270 24000 320
00:00:00.00> ADDWPT DLH902 45.8000,9.4500 24000
00:00:00.00> VS DLH902 0
00:00:00.00> LNAV DLH902 ON
00:02:00.00> HOLD
`,
  },
  {
    id: 'uav-fixedwing-avoidance',
    title: 'UAV Fixed-Wing 1v1 Avoidance',
    subtitle: '2 composite fixed-wing UAVs executing U-Space lateral & vertical avoidance',
    filename: 'uav_fixedwing_1v1.scn',
    content: `00:00:00.00> DT 0.5
00:00:00.00> ASAS OFF
00:00:00.00> PAN 45.48 9.20
00:00:00.00> ZOOM 0.9
00:00:00.00> CRE UAV01 FWUAV 45.4720 9.1800 58 1400 55
00:00:00.00> ADDWPT UAV01 45.4880,9.2220 1400
00:00:00.00> VS UAV01 0
00:00:00.00> LNAV UAV01 ON
00:00:00.00> CRE UAV02 FWUAV 45.4880 9.1820 122 1400 55
00:00:00.00> ADDWPT UAV02 45.4720,9.2200 1400
00:00:00.00> VS UAV02 0
00:00:00.00> LNAV UAV02 ON
00:00:38.00> HDG UAV01 95
00:00:38.00> ALT UAV01 1650 600
00:00:40.00> HDG UAV02 155
00:00:40.00> ALT UAV02 1200 600
00:01:08.00> LNAV UAV01 ON
00:01:12.00> LNAV UAV02 ON
00:02:00.00> HOLD
`,
  },
];
