// Apps Script のウェブアプリURL（デプロイ時に表示される …/exec で終わるURL）
// Apps Script 側を「デプロイを管理 > 編集 > 新バージョン」で更新すればURLは変わらないので、ここは最初に1回書くだけでOK
window.COUPON_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbxk8Rxx-p-05d2YtWodQRSRNB8JxGRRqrKOJOY8c2AX6_jW8w_MOAMFKB9G4sP8CujE/exec',
  TIMEOUT_MS: 25000,
};
