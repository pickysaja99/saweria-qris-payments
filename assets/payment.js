/**
 * ============================================================
 *  PG SAWERIA - PAYMENT GATEWAY QRIS
 *
 *  Core gateway Saweria untuk integrasi pembayaran MahirBelajar.
 *  Jangan edit di sini — update di repo aslinya
 *  (Desktop\Sc Bot\PG Saweria) lalu copy ulang ke sini.
 *  Perbedaan dari aslinya HANYA: path folder qr_codes (2 level up).
 * ============================================================
 */

const axios = require('axios');
const QRCode = require('qrcode');
const fs = require('fs');
const path = require('path');

const BACKEND = 'https://backend.saweria.co';
const FRONTEND = 'https://saweria.co';

const QR_OUTPUT_DIR = path.join(__dirname, 'data', 'qr_codes');

// Ensure QR output directory exists
if (!fs.existsSync(QR_OUTPUT_DIR)) {
    fs.mkdirSync(QR_OUTPUT_DIR, { recursive: true });
}

const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br',
    'Content-Type': 'application/json',
    'Origin': 'https://saweria.co',
    'Referer': 'https://saweria.co/',
    'Sec-Ch-Ua': '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
    'Sec-Ch-Ua-Mobile': '?0',
    'Sec-Ch-Ua-Platform': '"Windows"',
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'same-site'
};

/**
 * Create a QRIS payment via Saweria API
 * @param {string} saweriaUsername - Saweria username
 * @param {number} amount - Amount in IDR (min 1000)
 * @param {string} email - Donor email
 * @returns {Promise<{qrString: string, transactionId: string, qrImagePath: string, finalAmount: number}>}
 */
async function createPayment(saweriaUsername, amount, email) {
    try {
        if (amount < 1000) {
            throw new Error('Minimum amount is Rp 1.000');
        }

        // 1. Ambil user ID Saweria dari halaman profil. Ulangi hingga 3 kali
        // karena halaman Saweria kadang mengembalikan konten tanpa id user.
        let userId = null;
        for (let attempt = 1; attempt <= 3 && !userId; attempt += 1) {
            try {
                console.log(`[Payment] Loading ${FRONTEND}/${saweriaUsername} (attempt ${attempt}/3)`);
                const pageResponse = await axios.get(`${FRONTEND}/${saweriaUsername}`, {
                    timeout: 15000,
                    headers: {
                        ...headers,
                        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'Content-Type': 'text/html; charset=utf-8'
                    }
                });
                const pageContent = typeof pageResponse.data === 'string'
                    ? pageResponse.data
                    : JSON.stringify(pageResponse.data);
                const userIdMatch =
                    pageContent.match(/"id":"([0-9a-fA-F-]{36})"/) ||
                    pageContent.match(/"user_id":"([0-9a-fA-F-]{36})"/) ||
                    pageContent.match(/"id":"([0-9a-fA-F-]+)"/);
                if (userIdMatch) userId = userIdMatch[1];
            } catch (fetchErr) {
                console.warn(`[Payment] Gagal memuat halaman Saweria: ${fetchErr.message}`);
            }
            if (!userId && attempt < 3) {
                await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
            }
        }

        if (!userId) {
            throw new Error('Akun Saweria tidak ditemukan (User ID tidak dapat diekstrak)');
        }

        // 2. Create donation/payment
        const senderName = generateRandomName();
        const payload = {
            agree: true,
            notUnderage: true,
            message: generateRandomMessage(),
            amount: parseInt(amount),
            payment_type: 'qris',
            vote: '',
            currency: 'IDR',
            customer_info: {
                first_name: senderName,
                email: email,
                phone: ''
            }
        };

        const paymentResponse = await axios.post(`${BACKEND}/donations/${userId}`, payload, {
            headers: { ...headers, 'Content-Type': 'application/json' }
        });

        const paymentData = paymentResponse.data.data;
        const qrString = paymentData.qr_string;
        const transactionId = paymentData.id;
        // Saweria always adds random 3 digits to the payment amount. We MUST use this actual amount.
        const finalAmount = paymentData.amount || amount;

        if (!qrString) {
            throw new Error('Gagal mendapatkan QRIS string dari Saweria');
        }

        // 3. Generate QR code image
        const qrImagePath = path.join(QR_OUTPUT_DIR, `qris_${transactionId}.png`);
        await QRCode.toFile(qrImagePath, qrString, {
            errorCorrectionLevel: 'H',
            margin: 2,
            width: 400,
            color: {
                dark: '#000000',
                light: '#ffffff'
            }
        });

        console.log(`[Payment] QRIS created: ${transactionId} - Final Amount: ${finalAmount}`);
        return { qrString, transactionId, qrImagePath, finalAmount };

    } catch (error) {
        console.error('[Payment] Error creating payment:', error.message);
        throw error;
    }
}

/**
 * Check if a payment has been made
 * @param {string} transactionId
 * @returns {Promise<boolean>}
 */
async function checkPaymentStatus(transactionId) {
    try {
        const response = await axios.get(`${BACKEND}/donations/qris/${transactionId}`, { headers });
        const data = response.data.data;
        // When paid, qr_string becomes empty
        return data.qr_string === '';
    } catch (error) {
        console.error('[Payment] Error checking status:', error.message);
        return false;
    }
}

/**
 * Start polling payment status
 * @param {string} transactionId
 * @param {Function} onPaid - Callback when payment confirmed
 * @param {Function} onExpired - Callback when payment expired
 * @param {object} options
 * @returns {object} - { stop: Function }
 */
function startPaymentPolling(transactionId, onPaid, onExpired, options = {}) {
    const interval = options.interval || 5000;
    const timeout = options.timeout || 15 * 60 * 1000; // 15 minutes
    let stopped = false;
    let timerId = null;
    let timeoutId = null;

    const stop = () => {
        stopped = true;
        if (timerId) clearTimeout(timerId);
        if (timeoutId) clearTimeout(timeoutId);
    };

    // Set expiry timeout
    timeoutId = setTimeout(() => {
        if (!stopped) {
            stop();
            console.log(`[Payment] Transaction ${transactionId} expired`);
            if (onExpired) onExpired(transactionId);
        }
    }, timeout);

    // Polling loop
    const poll = async () => {
        if (stopped) return;

        try {
            const isPaid = await checkPaymentStatus(transactionId);
            if (isPaid) {
                stop();
                console.log(`[Payment] Transaction ${transactionId} PAID!`);
                if (onPaid) onPaid(transactionId);
                return;
            }
        } catch (error) {
            console.error(`[Payment] Poll error for ${transactionId}:`, error.message);
        }

        if (!stopped) {
            timerId = setTimeout(poll, interval);
        }
    };

    // Start first poll after 2 seconds
    timerId = setTimeout(poll, 2000);

    return { stop };
}

/**
 * Clean up QR image file
 */
function cleanupQRImage(qrImagePath) {
    try {
        if (fs.existsSync(qrImagePath)) {
            fs.unlinkSync(qrImagePath);
        }
    } catch (error) {
        console.error('[Payment] Error cleaning QR image:', error.message);
    }
}

// Helpers
function generateRandomName() {
    const names = ['Pembeli', 'Customer', 'Buyer', 'User', 'Guest'];
    const suffix = Math.floor(Math.random() * 9999);
    return `${names[Math.floor(Math.random() * names.length)]}${suffix}`;
}

function generateRandomMessage() {
    const messages = [
        'Pembelian produk',
        'Pembayaran order',
        'Terima kasih',
        'Support',
    ];
    return messages[Math.floor(Math.random() * messages.length)];
}

module.exports = {
    createPayment,
    checkPaymentStatus,
    startPaymentPolling,
    cleanupQRImage,
};
