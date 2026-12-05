# BWL.GG — 브롤스타즈 전적 검색

FCO.GG와 같은 디자인으로 만든 브롤스타즈 전적 사이트입니다. FCO.GG와는 완전히 별개로 배포합니다.

## 기능
- 로고: FCO.GG 로고에서 F만 B로 바꾼 것 (`brand/`, 테마별 4종 + 파비콘)
- 전적 검색 (플레이어 태그): 트로피, 최근 25경기 승률, 많이 쓴 브롤러, 경기별 팀 구성, 보유 브롤러
- 1:1 비교: 두 플레이어 기록 비교 + 최근 경기에서 맞붙은/같이 한 판
- 맵 로테이션, 트로피 랭킹(한국·글로벌·일본·미국, 플레이어·클럽), 클럽 검색
- 브롤러 도감: 최신 109명 전체, 가젯·스타 파워 사진과 설명, 등급·역할 필터 (API 키 없이도 동작)
- 테마 4종 (라이트·다크·네온·핑크)

## 배포 (Vercel)
1. https://developer.brawlstars.com 에서 API 키 발급
   - 허용 IP에 **45.79.218.79** 입력 (RoyaleAPI 프록시 IP — Vercel은 IP가 고정이 아니라서 이 프록시를 거칩니다)
2. Vercel에서 **새 프로젝트**를 만들고 이 저장소를 선택
   - Root Directory: `bwlgg`
3. Environment Variables에 `BS_API_KEY` = 발급받은 키
4. 배포 후 Domains에서 bwl.gg 연결

(선택) `BS_API_BASE` 로 API 주소를 바꿀 수 있습니다. 기본값 `https://bsproxy.royaleapi.dev/v1`.

## 참고
- 공식 API는 닉네임 검색을 지원하지 않아 태그로만 검색합니다.
- 브롤러·가젯·스타 파워·기어 이미지는 사이트 안(`img/`)에 들어 있습니다. 목록에 없는 새 이미지만 Brawlify CDN에서 받아옵니다.
- 새 브롤러가 나오면 `python3 tools/update-assets.py` 를 실행해 데이터(`data/brawlers.json`)와 이미지를 갱신하세요.
- API 키는 코드에 넣지 마세요 (환경변수로만).
