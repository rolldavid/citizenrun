/**
 * The entries of PostgreSQL's unaccent rules (the `unaccent` extension of PostgreSQL 17) whose
 * replacement keeps a letter, a digit or a space once lower-cased, written compactly for the web
 * bundle: `<first>[-<last>]:<replacement>` per run of code points (hexadecimal) that share one
 * replacement, already lower-cased and cut to a-z, 0-9 and spaces, which is all nameKey keeps.
 * The other entries only remove a character or give one that nameKey removes anyway
 * (L-name-key-mirror).
 */
const RUNS =
  'a9:c,ae:r,bc: 14,bd: 12,be: 34,c0-c5:a,c6:ae,c7:c,c8-cb:e,cc-cf:i,d0:d,d1:n,d2-d6:o,' +
  'd8:o,d9-dc:u,dd:y,de:th,df:ss,e0-e5:a,e6:ae,e7:c,e8-eb:e,ec-ef:i,f0:d,f1:n,f2-f6:o,f8:o,' +
  'f9-fc:u,fd:y,fe:th,ff:y,100-105:a,106-10d:c,10e-111:d,112-11b:e,11c-123:g,124-127:h,' +
  '128-131:i,132-133:ij,134-135:j,136-137:k,138:q,139-142:l,143-14b:n,14c-151:o,152-153:oe,' +
  '154-159:r,15a-161:s,162-167:t,168-173:u,174-175:w,176-178:y,179-17e:z,17f:s,180-183:b,' +
  '187-188:c,189-18c:d,190:e,191-192:f,193:g,195:hv,196-197:i,198-199:k,19a:l,19d-19e:n,' +
  '1a0-1a1:o,1a2-1a3:oi,1a4-1a5:p,1ab-1ae:t,1af-1b0:u,1b2:v,1b3-1b4:y,1b5-1b6:z,1c4-1c6:dz,' +
  '1c7-1c9:lj,1ca-1cc:nj,1cd-1ce:a,1cf-1d0:i,1d1-1d2:o,1d3-1dc:u,1de-1e1:a,1e4-1e7:g,' +
  '1e8-1e9:k,1ea-1ed:o,1f0:j,1f1-1f3:dz,1f4-1f5:g,1f8-1f9:n,1fa-1fb:a,200-203:a,204-207:e,' +
  '208-20b:i,20c-20f:o,210-213:r,214-217:u,218-219:s,21a-21b:t,21e-21f:h,221:d,224-225:z,' +
  '226-227:a,228-229:e,22a-231:o,232-233:y,234:l,235:n,236:t,237:j,238:db,239:qp,23a:a,' +
  '23b-23c:c,23d:l,23e:t,23f:s,240:z,243:b,244:u,246-247:e,248-249:j,24c-24d:r,24e-24f:y,' +
  '253:b,255:c,256-257:d,25b:e,25f:j,260-262:g,266-267:h,268:i,26a:i,26b-26d:l,271:m,' +
  '272-274:n,276:oe,27c-27e:r,280:r,282:s,288:t,289:u,28b:v,28f:y,290-291:z,299:b,29b:g,' +
  '29c:h,29d:j,29f:l,2a0:q,2a3:dz,2a5:dz,2a6:ts,2aa:ls,2ab:lz,1d00:a,1d01:ae,1d03:b,1d04:c,' +
  '1d05-1d06:d,1d07:e,1d0a:j,1d0b:k,1d0c:l,1d0d:m,1d0f:o,1d18:p,1d1b:t,1d1c:u,1d20:v,' +
  '1d21:w,1d22:z,1d6b:ue,1d6c:b,1d6d:d,1d6e:f,1d6f:m,1d70:n,1d71:p,1d72-1d73:r,1d74:s,' +
  '1d75:t,1d76:z,1d7a:th,1d7b:i,1d7d:p,1d7e:u,1d80:b,1d81:d,1d82:f,1d83:g,1d84:k,1d85:l,' +
  '1d86:m,1d87:n,1d88:p,1d89:r,1d8a:s,1d8c:v,1d8d:x,1d8e:z,1d8f:a,1d91:d,1d92-1d93:e,' +
  '1d96:i,1d99:u,1e00-1e01:a,1e02-1e07:b,1e08-1e09:c,1e0a-1e13:d,1e14-1e1d:e,1e1e-1e1f:f,' +
  '1e20-1e21:g,1e22-1e2b:h,1e2c-1e2f:i,1e30-1e35:k,1e36-1e3d:l,1e3e-1e43:m,1e44-1e4b:n,' +
  '1e4c-1e53:o,1e54-1e57:p,1e58-1e5f:r,1e60-1e69:s,1e6a-1e71:t,1e72-1e7b:u,1e7c-1e7f:v,' +
  '1e80-1e89:w,1e8a-1e8d:x,1e8e-1e8f:y,1e90-1e95:z,1e96:h,1e97:t,1e98:w,1e99:y,1e9a:a,' +
  '1e9c-1e9d:s,1e9e:ss,1ea0-1eb7:a,1eb8-1ec7:e,1ec8-1ecb:i,1ecc-1ee3:o,1ee4-1ef1:u,' +
  '1ef2-1ef9:y,1efa-1efb:ll,1efc-1efd:v,1efe-1eff:y,20a0:ce,20a2:cr,20a3:fr,20a4:l,' +
  '20a7:pts,20b9:rs,20ba:tl,2100:ac,2101:as,2102-2103:c,2105:co,2106:cu,2109:f,210a:g,' +
  '210b:h,210c:x,210d-210e:h,2110-2111:i,2112-2113:l,2115:n,2116:no,2117-2119:p,211a:q,' +
  '211b-211d:r,211e:rx,2121:tel,2124:z,2128:z,212c:b,212d:c,212f-2130:e,2131:f,2133:m,' +
  '2134:o,2139:i,213b:fax,2145-2146:d,2147:e,2148:i,2149:j,2150: 17,2151: 19,2152: 110,' +
  '2153: 13,2154: 23,2155: 15,2156: 25,2157: 35,2158: 45,2159: 16,215a: 56,215b: 18,' +
  '215c: 38,215d: 58,215e: 78,215f: 1,2160:i,2161:ii,2162:iii,2163:iv,2164:v,2165:vi,' +
  '2166:vii,2167:viii,2168:ix,2169:x,216a:xi,216b:xii,216c:l,216d:c,216e:d,216f:m,2170:i,' +
  '2171:ii,2172:iii,2173:iv,2174:v,2175:vi,2176:vii,2177:viii,2178:ix,2179:x,217a:xi,' +
  '217b:xii,217c:l,217d:c,217e:d,217f:m,2189: 03,2474:1,2475:2,2476:3,2477:4,2478:5,2479:6,' +
  '247a:7,247b:8,247c:9,247d:10,247e:11,247f:12,2480:13,2481:14,2482:15,2483:16,2484:17,' +
  '2485:18,2486:19,2487:20,2488:1,2489:2,248a:3,248b:4,248c:5,248d:6,248e:7,248f:8,2490:9,' +
  '2491:10,2492:11,2493:12,2494:13,2495:14,2496:15,2497:16,2498:17,2499:18,249a:19,249b:20,' +
  '249c:a,249d:b,249e:c,249f:d,24a0:e,24a1:f,24a2:g,24a3:h,24a4:i,24a5:j,24a6:k,24a7:l,' +
  '24a8:m,24a9:n,24aa:o,24ab:p,24ac:q,24ad:r,24ae:s,24af:t,24b0:u,24b1:v,24b2:w,24b3:x,' +
  '24b4:y,24b5:z,2c60-2c62:l,2c63:p,2c64:r,2c65:a,2c66:t,2c67-2c68:h,2c69-2c6a:k,' +
  '2c6b-2c6c:z,2c6e:m,2c71:v,2c72-2c73:w,2c74:v,2c78:e,2c7a:o,2c7e:s,2c7f:z,3007:0,' +
  '3371:hpa,3372:da,3373:au,3374:bar,3375:ov,3376:pc,3377:dm,337a:iu,3380:pa,3381:na,' +
  '3383:ma,3384:ka,3385:kb,3386:mb,3387:gb,3388:cal,3389:kcal,338a:pf,338b:nf,338e:mg,' +
  '338f:kg,3390:hz,3391:khz,3392:mhz,3393:ghz,3394:thz,3399:fm,339a:nm,339c:mm,339d:cm,' +
  '339e:km,33a7:ms,33a9:pa,33aa:kpa,33ab:mpa,33ac:gpa,33ad:rad,33ae:rads,33b0:ps,33b1:ns,' +
  '33b3:ms,33b4:pv,33b5:nv,33b7:mv,33b8:kv,33b9:mv,33ba:pw,33bb:nw,33bd:mw,33be:kw,33bf:mw,' +
  '33c2:am,33c3:bq,33c4:cc,33c5:cd,33c6:ckg,33c7:co,33c8:db,33c9:gy,33ca:ha,33cb:hp,' +
  '33cc:in,33cd:kk,33ce:km,33cf:kt,33d0:lm,33d1:ln,33d2:log,33d3:lx,33d4:mb,33d5:mil,' +
  '33d6:mol,33d7:ph,33d8:pm,33d9:ppm,33da:pr,33db:sr,33dc:sv,33dd:wb,33de:vm,33df:am,' +
  'a730:f,a731:s,a732-a733:aa,a734-a735:ao,a736-a737:au,a738-a73b:av,a73c-a73d:ay,' +
  'a740-a745:k,a746-a749:l,a74a-a74d:o,a74e-a74f:oo,a750-a755:p,a756-a759:q,a75e-a75f:v,' +
  'a760-a761:vy,a764-a767:th,a771:d,a772:l,a773:m,a774:n,a775-a776:r,a777:t,a779-a77a:d,' +
  'a77b-a77c:f,a786-a787:t,a790-a791:n,a792-a793:c,a7a0-a7a1:g,a7a2-a7a3:k,a7a4-a7a5:n,' +
  'a7a6-a7a7:r,a7a8-a7a9:s,a7aa:h,fb00:ff,fb01:fi,fb02:fl,fb03:ffi,fb04:ffl,fb05-fb06:st,' +
  'ff10:0,ff11:1,ff12:2,ff13:3,ff14:4,ff15:5,ff16:6,ff17:7,ff18:8,ff19:9,ff21:a,ff22:b,' +
  'ff23:c,ff24:d,ff25:e,ff26:f,ff27:g,ff28:h,ff29:i,ff2a:j,ff2b:k,ff2c:l,ff2d:m,ff2e:n,' +
  'ff2f:o,ff30:p,ff31:q,ff32:r,ff33:s,ff34:t,ff35:u,ff36:v,ff37:w,ff38:x,ff39:y,ff3a:z,' +
  'ff41:a,ff42:b,ff43:c,ff44:d,ff45:e,ff46:f,ff47:g,ff48:h,ff49:i,ff4a:j,ff4b:k,ff4c:l,' +
  'ff4d:m,ff4e:n,ff4f:o,ff50:p,ff51:q,ff52:r,ff53:s,ff54:t,ff55:u,ff56:v,ff57:w,ff58:x,' +
  'ff59:y,ff5a:z';

function rulesOf(runs: string): ReadonlyMap<string, string> {
  const rules = new Map<string, string>();
  for (const run of runs.split(',')) {
    const [span = '', replacement = ''] = run.split(':');
    const [first = '', last = first] = span.split('-');
    for (let code = parseInt(first, 16); code <= parseInt(last, 16); code += 1) {
      rules.set(String.fromCodePoint(code), replacement);
    }
  }
  return rules;
}

/** Each character the database's unaccent rules replace, with its replacement as nameKey keeps it. */
export const UNACCENT_RULES: ReadonlyMap<string, string> = rulesOf(RUNS);
