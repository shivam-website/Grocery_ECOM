const express = require("express");
const axios = require("axios");
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
require('dotenv').config();

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ====== CONFIG ======
const PORT = 5000;
const SEND_URL = "https://wasenderapi.com/api/send-message";

// Hotel Configuration
const hotelConfig = {
  name: "Hotel Management System",
  databaseDir: path.join(__dirname, 'data'),
  adminPassword: "admin123"
};

// ====== MONGODB CONNECTION ======
const MONGODB_URI = 'mongodb+srv://shivamsah165_db_user:AdTIAv2Fjajrcq85@cluster0.br8g3bv.mongodb.net/?appName=Cluster0';
let isConnected = false;

async function connectDB() {
  try {
    await mongoose.connect(MONGODB_URI);
    isConnected = true;
    console.log('✅ MongoDB connected successfully');
  } catch (err) {
    console.error('❌ MongoDB connection error:', err);
    // Fallback to file storage if DB connection fails
    console.log('⚠️ Using file storage as fallback');
    isConnected = false;
  }
}

// ====== MONGODB SCHEMAS ======
const hotelSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  whatsappNumber: { type: String, required: true },
  whatsappInstanceId: { type: String, default: null },
  whatsappApiKey: { type: String, default: null },
  adminUsername: { type: String, required: true },
  adminPassword: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
  webhookUrl: { type: String },
  credentialsHash: { type: String, default: null }
});

const orderSchema = new mongoose.Schema({
  id: { type: Number, required: true },
  room: { type: String, required: true },
  items: [{
    name: { type: String, required: true },
    price: { type: Number, required: true },
    quantity: { type: Number, required: true },
    subtotal: { type: Number, required: true }
  }],
  total: { type: Number, required: true },
  guestNumber: { type: String, required: true },
  status: { 
    type: String, 
    required: true,
    enum: ['Pending', 'Confirmed', 'Preparing', 'Delivered', 'Cancelled'],
    default: 'Pending'
  },
  timestamp: { type: Date, default: Date.now },
  hotelId: { type: String, required: true },
  updatedAt: { type: Date, default: Date.now }
});

const webhookErrorSchema = new mongoose.Schema({
  timestamp: { type: Date, default: Date.now },
  debugInfo: { type: Object },
  webhookSummary: { type: Object }
});

// Create indexes
orderSchema.index({ hotelId: 1, status: 1 });
orderSchema.index({ hotelId: 1, timestamp: -1 });
hotelSchema.index({ whatsappNumber: 1 }, { unique: true });

// Models
const Hotel = mongoose.model('Hotel', hotelSchema);
const Order = mongoose.model('Order', orderSchema);
const WebhookError = mongoose.model('WebhookError', webhookErrorSchema);

// ====== DATABASE HELPER FUNCTIONS ======
async function loadHotels() {
  if (isConnected) {
    try {
      return await Hotel.find({});
    } catch (err) {
      console.error('Failed to load hotels from DB:', err);
      return [];
    }
  } else {
    // Fallback to file storage
    const filePath = path.join(__dirname, 'data', 'hotels.json');
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify([]));
      return [];
    }
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    } catch (err) {
      console.error('Failed to load hotels:', err);
      return [];
    }
  }
}

async function saveHotel(hotel) {
  if (isConnected) {
    try {
      const existingHotel = await Hotel.findOne({ id: hotel.id });
      if (existingHotel) {
        await Hotel.updateOne({ id: hotel.id }, hotel);
      } else {
        await Hotel.create(hotel);
      }
      return true;
    } catch (err) {
      console.error('Failed to save hotel to DB:', err);
      return false;
    }
  } else {
    // Fallback to file storage
    let hotels = await loadHotels();
    const index = hotels.findIndex(h => h.id === hotel.id);
    if (index >= 0) {
      hotels[index] = hotel;
    } else {
      hotels.push(hotel);
    }
    
    const filePath = path.join(__dirname, 'data', 'hotels.json');
    try {
      fs.writeFileSync(filePath, JSON.stringify(hotels, null, 2));
      return true;
    } catch (err) {
      console.error('Failed to save hotels:', err);
      return false;
    }
  }
}

async function deleteHotel(hotelId) {
  if (isConnected) {
    try {
      await Hotel.deleteOne({ id: hotelId });
      await Order.deleteMany({ hotelId: hotelId });
      return true;
    } catch (err) {
      console.error('Failed to delete hotel from DB:', err);
      return false;
    }
  } else {
    // Fallback to file storage
    let hotels = await loadHotels();
    const filteredHotels = hotels.filter(h => h.id !== hotelId);
    
    const filePath = path.join(__dirname, 'data', 'hotels.json');
    try {
      fs.writeFileSync(filePath, JSON.stringify(filteredHotels, null, 2));
      
      // Delete orders file
      const ordersFilePath = path.join(__dirname, 'data', `orders_${hotelId}.json`);
      if (fs.existsSync(ordersFilePath)) {
        fs.unlinkSync(ordersFilePath);
      }
      return true;
    } catch (err) {
      console.error('Failed to delete hotel:', err);
      return false;
    }
  }
}

async function loadOrders(hotelId) {
  if (isConnected) {
    try {
      return await Order.find({ hotelId: hotelId }).sort({ timestamp: -1 });
    } catch (err) {
      console.error(`Failed to load orders for hotel ${hotelId}:`, err);
      return [];
    }
  } else {
    // Fallback to file storage
    const filePath = path.join(__dirname, 'data', `orders_${hotelId}.json`);
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, '[]');
      return [];
    }
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    } catch (err) {
      console.error(`Failed to load orders for hotel ${hotelId}:`, err);
      return [];
    }
  }
}

async function saveOrder(order) {
  if (isConnected) {
    try {
      const existingOrder = await Order.findOne({ id: order.id, hotelId: order.hotelId });
      if (existingOrder) {
        await Order.updateOne({ id: order.id, hotelId: order.hotelId }, order);
      } else {
        await Order.create(order);
      }
      return true;
    } catch (err) {
      console.error('Failed to save order to DB:', err);
      return false;
    }
  } else {
    // Fallback to file storage
    let orders = await loadOrders(order.hotelId);
    const index = orders.findIndex(o => o.id === order.id);
    if (index >= 0) {
      orders[index] = order;
    } else {
      orders.push(order);
    }
    
    const filePath = path.join(__dirname, 'data', `orders_${order.hotelId}.json`);
    try {
      fs.writeFileSync(filePath, JSON.stringify(orders, null, 2));
      return true;
    } catch (err) {
      console.error(`Failed to save orders for hotel ${order.hotelId}:`, err);
      return false;
    }
  }
}

async function deleteOrder(orderId, hotelId) {
  if (isConnected) {
    try {
      await Order.deleteOne({ id: orderId, hotelId: hotelId });
      return true;
    } catch (err) {
      console.error('Failed to delete order from DB:', err);
      return false;
    }
  } else {
    // Fallback to file storage
    let orders = await loadOrders(hotelId);
    const filteredOrders = orders.filter(o => o.id !== orderId);
    
    if (filteredOrders.length === orders.length) {
      return false;
    }
    
    const filePath = path.join(__dirname, 'data', `orders_${hotelId}.json`);
    try {
      fs.writeFileSync(filePath, JSON.stringify(filteredOrders, null, 2));
      return true;
    } catch (err) {
      console.error(`Failed to delete order for hotel ${hotelId}:`, err);
      return false;
    }
  }
}

async function saveWebhookError(webhookData, debugInfo) {
  if (isConnected) {
    try {
      await WebhookError.create({
        timestamp: new Date(),
        debugInfo: debugInfo,
        webhookSummary: {
          event: webhookData.event,
          dataKeys: webhookData.data ? Object.keys(webhookData.data) : []
        }
      });
      console.log('📝 Error logged to MongoDB');
    } catch (err) {
      console.error('Failed to save webhook error to DB:', err);
    }
  } else {
    // Fallback to file storage
    try {
      const errorLogFile = path.join(__dirname, 'data', 'webhook_errors.json');
      let errors = [];
      
      if (fs.existsSync(errorLogFile)) {
        errors = JSON.parse(fs.readFileSync(errorLogFile, 'utf-8'));
      }
      
      const errorEntry = {
        timestamp: new Date().toISOString(),
        debugInfo: debugInfo,
        webhookSummary: {
          event: webhookData.event,
          dataKeys: webhookData.data ? Object.keys(webhookData.data) : []
        }
      };
      
      errors.push(errorEntry);
      
      // Keep only last 50 errors
      if (errors.length > 50) {
        errors = errors.slice(-50);
      }
      
      fs.writeFileSync(errorLogFile, JSON.stringify(errors, null, 2));
      console.log(`📝 Error logged to ${errorLogFile}`);
      
    } catch (err) {
      console.error('Failed to save error log:', err);
    }
  }
}

async function saveAllHotels(hotelsArray) {
  if (isConnected) {
    try {
      // Clear existing hotels
      await Hotel.deleteMany({});
      
      // Insert all hotels
      if (hotelsArray.length > 0) {
        await Hotel.insertMany(hotelsArray);
      }
      return true;
    } catch (err) {
      console.error('Failed to save all hotels to DB:', err);
      return false;
    }
  } else {
    // Fallback to file storage
    const filePath = path.join(__dirname, 'data', 'hotels.json');
    try {
      fs.writeFileSync(filePath, JSON.stringify(hotelsArray, null, 2));
      return true;
    } catch (err) {
      console.error('Failed to save all hotels:', err);
      return false;
    }
  }
}

// ====== INITIALIZE ======
let hotels = [];
let activeSessions = {}; // token -> hotelId (NEVER expires until logout)
let guestConversations = new Map(); // guestPhone -> {room: null, items: []}

// Initialize data directory for fallback
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// Load hotels on startup
async function initializeData() {
  await connectDB();
  hotels = await loadHotels();
  console.log(`🏨 Loaded ${hotels.length} hotels from ${isConnected ? 'MongoDB' : 'file storage'}`);
}

// ====== UPDATED HELPER FUNCTIONS ======
function getHotelByPhone(phone) {
  return hotels.find(h => h.whatsappNumber === phone);
}

function getHotelById(id) {
  return hotels.find(h => h.id === id);
}

function getHotelByInstanceId(instanceId) {
  return hotels.find(h => h.whatsappInstanceId === instanceId);
}

async function sendWhatsAppMessage(phone, message, hotel) {
  console.log(`📤 Attempting to send message via hotel: ${hotel.name}`);
  console.log(`   To: ${phone}`);
  console.log(`   Using Instance ID: ${hotel.whatsappInstanceId}`);
  console.log(`   API Key: ${hotel.whatsappApiKey ? 'Configured' : 'Missing!'}`);
  
  if (!hotel.whatsappApiKey || !hotel.whatsappInstanceId) {
    console.log(`❌ Hotel ${hotel.name} missing WhatsApp credentials!`);
    return false;
  }
  
  try {
    const response = await axios.post(
      SEND_URL,
      {
        instance_id: hotel.whatsappInstanceId,
        to: phone,
        text: message
      },
      {
        headers: {
          Authorization: `Bearer ${hotel.whatsappApiKey}`,
          "Content-Type": "application/json"
        },
        timeout: 10000
      }
    );
    
    console.log(`✅ Message sent successfully`);
    console.log(`   Response: ${response.status} ${response.statusText}`);
    
    return true;
  } catch (err) {
    console.error(`❌ Send failed:`);
    console.error(`   Error: ${err.message}`);
    if (err.response) {
      console.error(`   Status: ${err.response.status}`);
      console.error(`   Data: ${JSON.stringify(err.response.data)}`);
    }
    return false;
  }
}

function generateHotelId() {
  return Date.now().toString();
}

function generateRandomPassword(length = 8) {
  return Math.random().toString(36).slice(-length);
}

// ====== ENHANCED MESSAGE PARSING ======
const menuItems = {
  'continental breakfast': 500,
  'full english breakfast': 750,
  'pancakes': 450,
  'pancakes with maple syrup': 450,
  'grilled chicken sandwich': 650,
  'margherita pizza': 800,
  'vegetable pasta': 550,
  'grilled salmon': 1200,
  'beef steak': 1500,
  'vegetable curry': 600,
  'club sandwich': 450,
  'chicken burger': 550,
  'chocolate lava cake': 350
};

function extractOrderDetails(message) {
  const lowerMsg = message.toLowerCase().trim();
  console.log(`🔍 Parsing message: "${lowerMsg}"`);
  
  // First, try to extract room number
  let roomNumber = null;
  let remainingText = lowerMsg;
  
  // Try different room patterns
  const roomPatterns = [
    /room\s+(\d{2,4})/i,
    /rm\s+(\d{2,4})/i,
    /#\s*(\d{2,4})/i,
    /room\s*#\s*(\d{2,4})/i,
    /^(\d{2,4})\b/
  ];
  
  for (const pattern of roomPatterns) {
    const match = lowerMsg.match(pattern);
    if (match) {
      roomNumber = match[1];
      // Remove the room part from the message
      remainingText = lowerMsg.replace(pattern, '').replace(/\s*,\s*/, ' ').trim();
      console.log(`🏨 Found room: ${roomNumber}, remaining: "${remainingText}"`);
      break;
    }
  }
  
  // If no room found in patterns, check for standalone room number
  if (!roomNumber) {
    const standaloneRoom = lowerMsg.match(/\b(\d{3,4})\b/);
    if (standaloneRoom && !isNaN(standaloneRoom[1])) {
      roomNumber = standaloneRoom[1];
      remainingText = lowerMsg.replace(standaloneRoom[0], '').trim();
    }
  }
  
  // Now extract items and quantities
  const items = [];
  
  for (const [itemName, price] of Object.entries(menuItems)) {
    if (remainingText.includes(itemName)) {
      // Try to get quantity
      let quantity = 1;
      const quantityPattern = new RegExp(`(\\d+|one|two|three|four|five|a|an)\\s+${itemName}`, 'i');
      const quantityMatch = remainingText.match(quantityPattern);
      
      if (quantityMatch) {
        const quantityText = quantityMatch[1].toLowerCase();
        quantity = convertWordToNumber(quantityText);
      } else {
        // Check if item name appears multiple times
        const itemRegex = new RegExp(itemName, 'gi');
        const matches = remainingText.match(itemRegex);
        if (matches && matches.length > 1) {
          quantity = matches.length;
        }
      }
      
      items.push({
        name: itemName.charAt(0).toUpperCase() + itemName.slice(1),
        price: price,
        quantity: quantity
      });
      
      console.log(`🍽️ Found item: ${itemName} x${quantity}`);
    }
  }
  
  return { roomNumber, items, remainingText };
}

function convertWordToNumber(word) {
  const numbers = {
    'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5,
    'six': 6, 'seven': 7, 'eight': 8, 'nine': 9, 'ten': 10,
    'a': 1, 'an': 1
  };
  return numbers[word] || parseInt(word) || 1;
}

// ====== WEBHOOK HANDLER ======
app.post("/webhook", async (req, res) => {
  console.log("📱 Incoming webhook received");
  
  // Log the webhook structure for debugging
  const webhookEvent = req.body.event;
  console.log(`📋 Event: ${webhookEvent}`);
  console.log(`🆔 Session ID from webhook: ${req.body.sessionId}`);
  console.log(`🕐 Timestamp: ${req.body.timestamp}`);

  // Only process incoming messages
  if (webhookEvent !== "messages.received") {
    console.log(`⏭️ Skipping non-message event`);
    return res.sendStatus(200);
  }

  const msg = req.body.data?.messages;
  if (!msg) {
    console.log("❌ No message data in webhook");
    return res.sendStatus(200);
  }

  const text = msg.messageBody;
  const jid = msg.remoteJid;
  
  // Skip non-text messages
  if (!text) {
    console.log(`🎵 Non-text message received`);
    return res.sendStatus(200);
  }

  console.log(`📝 Message: "${text}"`);
  console.log(`👤 From JID: ${jid}`);

  // ====== CRITICAL: IDENTIFY WHICH HOTEL ======
  let targetHotel = null;
  
  console.log("\n🔍 Starting hotel identification process...");
  
  // METHOD 1: Try to match by sessionId (this is what Wasender sends)
  const webhookSessionId = req.body.sessionId;
  if (webhookSessionId) {
    console.log(`🔑 Webhook Session ID: ${webhookSessionId.substring(0, 20)}...`);
    
    // 1. Check if sessionId matches any hotel's API key
    for (const hotel of hotels) {
      if (hotel.whatsappApiKey && hotel.whatsappApiKey === webhookSessionId) {
        console.log(`✅ Matched by API Key: ${hotel.name}`);
        targetHotel = hotel;
        break;
      }
    }
    
    // 2. Check if sessionId contains instance ID
    if (!targetHotel) {
      for (const hotel of hotels) {
        if (hotel.whatsappInstanceId && webhookSessionId.includes(hotel.whatsappInstanceId)) {
          console.log(`✅ Session ID contains Instance ID ${hotel.whatsappInstanceId}: ${hotel.name}`);
          targetHotel = hotel;
          break;
        }
      }
    }
    
    // 3. Check if instance ID is in sessionId somewhere
    if (!targetHotel) {
      for (const hotel of hotels) {
        if (hotel.whatsappInstanceId) {
          const instanceIdPattern = new RegExp(hotel.whatsappInstanceId, 'i');
          if (instanceIdPattern.test(webhookSessionId)) {
            console.log(`✅ Found Instance ID ${hotel.whatsappInstanceId} in Session ID: ${hotel.name}`);
            targetHotel = hotel;
            break;
          }
        }
      }
    }
  }

  // METHOD 2: Check if sender is a hotel admin (hotel WhatsApp number)
  if (!targetHotel && msg.key?.cleanedSenderPn) {
    const senderPhone = msg.key.cleanedSenderPn.replace(/\D/g, '');
    console.log(`📱 Sender phone (cleaned): ${senderPhone}`);
    
    for (const hotel of hotels) {
      const hotelNumberClean = hotel.whatsappNumber.replace(/\D/g, '');
      
      if (senderPhone === hotelNumberClean) {
        console.log(`🤵 Message FROM hotel admin: ${hotel.name}`);
        targetHotel = hotel;
        
        // Send admin help message
        await sendWhatsAppMessage(senderPhone, 
          `🏨 ${hotel.name} Admin Panel\n\n` +
          `✅ Bot is online!\n` +
          `📱 Hotel WhatsApp: ${hotel.whatsappNumber}\n` +
          `🆔 Instance ID: ${hotel.whatsappInstanceId || 'Not set'}\n` +
          `🔑 API Key: ${hotel.whatsappApiKey ? 'Configured' : 'Not set'}\n\n` +
          `👥 Guests message: ${hotel.whatsappNumber}\n` +
          `🔗 Admin: http://localhost:${PORT}/admin\n\n` +
          `📊 Status: ${hotel.whatsappApiKey && hotel.whatsappInstanceId ? '✅ Fully Configured' : '⚠️ Needs Configuration'}`,
          hotel
        );
        
        return res.sendStatus(200);
      }
    }
  }

  // METHOD 3: Last resort - if only one hotel, assume it's for that hotel
  if (!targetHotel && hotels.length === 1) {
    console.log(`ℹ️ Only one hotel available, assuming it's for: ${hotels[0].name}`);
    targetHotel = hotels[0];
  }

  // If still no hotel identified
  if (!targetHotel) {
    console.log(`❌ FAILED to identify hotel!`);
    console.log(`   Hotels available: ${hotels.length}`);
    console.log(`   Session ID from webhook: ${webhookSessionId ? webhookSessionId.substring(0, 30) + '...' : 'None'}`);
    console.log(`   Sender: ${msg.key?.cleanedSenderPn || 'Unknown'}`);
    
    // Save error for debugging
    await saveWebhookError(req.body, {
      error: "Hotel identification failed",
      hotelsCount: hotels.length,
      webhookSessionId: webhookSessionId,
      senderPhone: msg.key?.cleanedSenderPn
    });
    
    return res.sendStatus(200);
  }

  // ====== PROCESS MESSAGE ======
  console.log(`\n✅ Identified hotel: ${targetHotel.name}`);
  console.log(`   WhatsApp: ${targetHotel.whatsappNumber}`);
  console.log(`   Instance ID: ${targetHotel.whatsappInstanceId}`);
  console.log(`   API Key configured: ${!!targetHotel.whatsappApiKey}`);
  
  // Extract guest phone
  let guestPhone = 'unknown';
  if (msg.key?.cleanedSenderPn) {
    guestPhone = msg.key.cleanedSenderPn.replace(/\D/g, '');
    console.log(`👤 Guest phone: ${guestPhone}`);
  }
  
  // Check if this is the hotel's own number (admin)
  const hotelNumberClean = targetHotel.whatsappNumber.replace(/\D/g, '');
  if (guestPhone === hotelNumberClean) {
    console.log(`🤵 Admin message, sending help...`);
    await sendWhatsAppMessage(guestPhone, 
      `🏨 ${targetHotel.name}\n\n` +
      `I'm your WhatsApp ordering bot!\n\n` +
      `Guests can:\n` +
      `• Send "menu" to see food options\n` +
      `• Order with: "Room 101, 2 pizzas"\n` +
      `• Check status with: "status"\n` +
      `• Cancel with: "cancel"\n\n` +
      `Admin: http://localhost:${PORT}/admin`,
      targetHotel
    );
    return res.sendStatus(200);
  }

  // Process as guest message
  console.log(`📨 Processing guest message...`);
  await handleGuestMessage(guestPhone, text, targetHotel);

  res.sendStatus(200);
});

// ====== ADD HOTEL CONFIGURATION VALIDATION ======
app.post('/api/hotels/:id/validate-webhook', async (req, res) => {
  const token = req.headers['x-auth-token'];
  
  if (!token || !activeSessions[token]) {
    return res.status(401).json({ error: 'Invalid session' });
  }
  
  const session = activeSessions[token];
  const hotel = getHotelById(session.hotelId);
  
  if (!hotel) {
    return res.status(404).json({ error: 'Hotel not found' });
  }
  
  // Create a test payload to help debug
  const testPayload = {
    hotel: {
      name: hotel.name,
      whatsappNumber: hotel.whatsappNumber,
      whatsappInstanceId: hotel.whatsappInstanceId,
      whatsappApiKey: hotel.whatsappApiKey ? '***' + hotel.whatsappApiKey.slice(-4) : 'Not set'
    },
    webhookInfo: {
      url: `http://localhost:${PORT}/webhook`,
      expectedFields: [
        'event',
        'sessionId',
        'timestamp',
        'data.messages'
      ],
      note: "Wasender sends 'sessionId' in webhook, not 'instance_id'"
    },
    matchingAnalysis: {
      sessionIdMatchesApiKey: hotel.whatsappApiKey ? 
        `Session ID from webhook should match API Key (${hotel.whatsappApiKey.substring(0, 20)}...)` : 
        'API Key not configured',
      instanceIdInSessionId: hotel.whatsappInstanceId ? 
        `Instance ID (${hotel.whatsappInstanceId}) might be in Session ID` : 
        'Instance ID not configured'
    },
    testInstructions: [
      '1. Send a message to your hotel WhatsApp number',
      '2. Check server logs for webhook details',
      '3. Compare Session ID in webhook with your API Key',
      '4. Ensure webhook URL is correct in Wasender'
    ]
  };
  
  res.json(testPayload);
});

// ====== HOTEL CREATION ======
app.post('/api/hotels', async (req, res) => {
  const { name, whatsappNumber, whatsappInstanceId, whatsappApiKey } = req.body;
  
  if (!name || !whatsappNumber) {
    return res.status(400).json({ error: 'Name and WhatsApp number are required' });
  }
  
  // Clean WhatsApp number
  const cleanWhatsAppNumber = whatsappNumber.replace(/\D/g, '');
  if (cleanWhatsAppNumber.length < 10) {
    return res.status(400).json({ error: 'Invalid WhatsApp number' });
  }
  
  const formattedNumber = `+${cleanWhatsAppNumber}`;
  
  // Check for duplicate numbers
  for (const hotel of hotels) {
    const existingNumber = hotel.whatsappNumber.replace(/\D/g, '');
    if (existingNumber === cleanWhatsAppNumber) {
      return res.status(400).json({ 
        error: 'WhatsApp number already registered',
        existingHotel: hotel.name
      });
    }
  }
  
  const hotelId = generateHotelId();
  const adminUsername = name.toLowerCase().replace(/\s+/g, '_') + '_admin';
  const adminPassword = generateRandomPassword();
  
  const newHotel = {
    id: hotelId,
    name: name,
    whatsappNumber: formattedNumber,
    whatsappInstanceId: whatsappInstanceId || null,
    whatsappApiKey: whatsappApiKey || null,
    adminUsername: adminUsername,
    adminPassword: adminPassword,
    createdAt: new Date().toISOString(),
    webhookUrl: `http://localhost:${PORT}/webhook`,
    credentialsHash: whatsappApiKey ? 
      crypto.createHash('sha256').update(whatsappApiKey).digest('hex').substring(0, 16) : 
      null
  };
  
  // Save to database
  const saved = await saveHotel(newHotel);
  if (!saved) {
    return res.status(500).json({ error: 'Failed to save hotel to database' });
  }
  
  hotels.push(newHotel);
  
  console.log(`🏨 New hotel created: ${name} (${formattedNumber})`);
  
  res.json({
    success: true,
    hotel: {
      id: hotelId,
      name: name,
      whatsappNumber: formattedNumber,
      whatsappInstanceId: whatsappInstanceId,
      whatsappApiKey: whatsappApiKey,
      adminUsername: adminUsername,
      adminPassword: adminPassword,
      loginUrl: `http://localhost:${PORT}/admin/login.html`
    },
    configuration: {
      webhookUrl: `http://localhost:${PORT}/webhook`,
      important: "In Wasender, set webhook to above URL",
      note: "Wasender sends 'sessionId' in webhook (usually the API Key)"
    }
  });
});

// ====== NEW HELPER FUNCTIONS ======
function findInstanceIdInWebhook(webhookData) {
  const search = (obj, path = '') => {
    for (const key in obj) {
      const value = obj[key];
      const currentPath = path ? `${path}.${key}` : key;
      
      if (typeof value === 'string') {
        if (/^\d{4,6}$/.test(value)) {
          console.log(`🔎 Found numeric ID at ${currentPath}: ${value}`);
          return value;
        }
        if (key.toLowerCase().includes('instance') || key.toLowerCase().includes('session')) {
          console.log(`🔎 Found instance/session at ${currentPath}: ${value}`);
          return value;
        }
      } else if (typeof value === 'object' && value !== null) {
        const result = search(value, currentPath);
        if (result) return result;
      }
    }
    return null;
  };
  
  return search(webhookData);
}

function extractGuestPhone(jid, msg) {
  if (!jid) return 'unknown';
  
  let phone = jid.replace(/@lid$/, '').replace(/@s\.whatsapp\.net$/, '').replace(/@g\.us$/, '');
  phone = phone.replace(/\D/g, '');
  
  if (phone.length > 15 && msg.key?.cleanedSenderPn) {
    phone = msg.key.cleanedSenderPn.replace(/\D/g, '');
  }
  
  if (phone.length === 10) {
    phone = '977' + phone;
  }
  
  return phone;
}

// ====== ADD ADMIN TOOLS FOR DEBUGGING ======
app.get('/api/admin/webhook-test', async (req, res) => {
  const token = req.headers['x-auth-token'];
  
  if (!token || !activeSessions[token]) {
    return res.status(401).json({ error: 'Invalid session' });
  }
  
  const session = activeSessions[token];
  const hotel = getHotelById(session.hotelId);
  
  if (!hotel) {
    return res.status(404).json({ error: 'Hotel not found' });
  }
  
  const sampleWebhook = {
    event: "messages.received",
    sessionId: "test_" + Date.now(),
    data: {
      messages: {
        key: {
          id: "TEST_ID_" + Date.now(),
          fromMe: false,
          remoteJid: "98033232556040@lid",
          senderPn: `${hotel.whatsappNumber.replace('+', '')}@s.whatsapp.net`,
          cleanedSenderPn: hotel.whatsappNumber.replace('+', ''),
          senderLid: "98033232556040@lid",
          addressingMode: "lid"
        },
        messageTimestamp: Math.floor(Date.now() / 1000),
        pushName: "Test User",
        broadcast: false,
        message: {
          conversation: "Test message from hotel " + hotel.name,
          messageContextInfo: {
            deviceListMetadata: {
              senderKeyHash: "test_hash",
              senderTimestamp: "1769273915",
              recipientKeyHash: "test_recipient_hash",
              recipientTimestamp: "1769332812"
            },
            deviceListMetadataVersion: 2,
            messageSecret: "test_secret"
          }
        },
        messageBody: "Test message from hotel " + hotel.name,
        remoteJid: "98033232556040@lid",
        id: "TEST_ID_" + Date.now()
      }
    },
    timestamp: Date.now()
  };
  
  res.json({
    success: true,
    hotel: {
      name: hotel.name,
      whatsappNumber: hotel.whatsappNumber,
      instanceId: hotel.whatsappInstanceId
    },
    sampleWebhook: sampleWebhook,
    instructions: "Use this sample to test your webhook configuration",
    testEndpoint: `POST http://localhost:${PORT}/webhook`
  });
});

// ====== UPDATE HOTEL CONFIGURATION CHECK ======
app.get('/api/admin/check-config', async (req, res) => {
  const token = req.headers['x-auth-token'];
  
  if (!token || !activeSessions[token]) {
    return res.status(401).json({ error: 'Invalid session' });
  }
  
  const session = activeSessions[token];
  const hotel = getHotelById(session.hotelId);
  
  if (!hotel) {
    return res.status(404).json({ error: 'Hotel not found' });
  }
  
  const configStatus = {
    hotel: {
      name: hotel.name,
      id: hotel.id
    },
    whatsapp: {
      number: hotel.whatsappNumber,
      configured: !!(hotel.whatsappApiKey && hotel.whatsappInstanceId),
      hasApiKey: !!hotel.whatsappApiKey,
      hasInstanceId: !!hotel.whatsappInstanceId,
      instanceId: hotel.whatsappInstanceId
    },
    webhook: {
      url: `http://localhost:${PORT}/webhook`,
      status: 'Ready'
    },
    database: {
      type: isConnected ? 'MongoDB' : 'File Storage',
      connected: isConnected
    },
    instructions: hotel.whatsappInstanceId ? 
      [
        `✅ Hotel configured`,
        `📱 WhatsApp: ${hotel.whatsappNumber}`,
        `🆔 Instance ID: ${hotel.whatsappInstanceId}`,
        `🔗 Webhook URL: http://localhost:${PORT}/webhook`,
        `📝 Tell guests to message: ${hotel.whatsappNumber}`,
        `💾 Database: ${isConnected ? 'MongoDB ✅' : 'File Storage ⚠️'}`
      ] :
      [
        `⚠️ WhatsApp not configured`,
        `1. Go to WasenderAPI.com`,
        `2. Create instance for: ${hotel.whatsappNumber}`,
        `3. Get Instance ID and API Key`,
        `4. Add them in dashboard`,
        `5. Set webhook to: http://localhost:${PORT}/webhook`
      ]
  };
  
  res.json(configStatus);
});

// Update the getHotelByInstanceId function to be more flexible:
function getHotelByInstanceId(instanceId) {
  if (!instanceId) return null;
  
  let hotel = hotels.find(h => h.whatsappInstanceId === instanceId);
  
  if (!hotel) {
    hotel = hotels.find(h => 
      h.whatsappInstanceId && 
      (h.whatsappInstanceId.includes(instanceId) || instanceId.includes(h.whatsappInstanceId))
    );
  }
  
  return hotel;
}

function cleanPhoneNumber(phone) {
  if (!phone) return '';
  let cleaned = phone.toString().replace(/[^\d+]/g, '');
  
  if (cleaned.startsWith('+')) {
    return cleaned;
  } else if (cleaned.startsWith('91') && cleaned.length >= 12) {
    return `+${cleaned}`;
  } else if (cleaned.startsWith('977') && cleaned.length >= 13) {
    return `+${cleaned}`;
  } else if (cleaned.length >= 10) {
    if (cleaned.match(/^[6-9]\d{9}$/)) {
      return `+91${cleaned}`;
    }
    if (cleaned.match(/^9\d{9}$/)) {
      return `+977${cleaned}`;
    }
  }
  
  return `+${cleaned}`;
}

// ====== ENHANCED GUEST MESSAGE HANDLER ======
async function handleGuestMessage(guestPhone, message, hotel) {
  console.log(`🏨 Processing for hotel ${hotel.name} (${hotel.whatsappNumber})`);
  
  let conversation = guestConversations.get(guestPhone) || {
    room: null,
    items: [],
    step: 'start'
  };
  
  const lowerMsg = message.toLowerCase().trim();
  
  // Check for greetings
  if (lowerMsg === 'hi' || lowerMsg === 'hello' || lowerMsg === 'hey' || 
      lowerMsg === 'good morning' || lowerMsg === 'good afternoon' || 
      lowerMsg === 'good evening' || lowerMsg.includes('help')) {
    
    conversation = { room: null, items: [], step: 'start' };
    guestConversations.set(guestPhone, conversation);
    
    await sendWhatsAppMessage(guestPhone, 
      `🏨 Welcome to ${hotel.name}!\n\n` +
      `I'm your hotel assistant. You can:\n` +
      `• Type "menu" to see food options\n` +
      `• Order food by saying: "Room 101, 2 vegetable curry"\n` +
      `• Type "status" to check your order\n` +
      `• Type "cancel" to cancel order`,
      hotel
    );
    return;
  }
  
  // Check for menu request
  if (lowerMsg === 'menu' || lowerMsg.includes('what do you have') || 
      lowerMsg.includes('show menu') || lowerMsg.includes('food options')) {
    
    let menuText = `🍽️ *${hotel.name} Menu*\n\n`;
    menuText += `*Breakfast:*\n`;
    menuText += `• Continental Breakfast - ₹500\n`;
    menuText += `• Full English Breakfast - ₹750\n`;
    menuText += `• Pancakes with Maple Syrup - ₹450\n\n`;
    
    menuText += `*Lunch:*\n`;
    menuText += `• Grilled Chicken Sandwich - ₹650\n`;
    menuText += `• Margherita Pizza - ₹800\n`;
    menuText += `• Vegetable Pasta - ₹550\n\n`;
    
    menuText += `*Dinner:*\n`;
    menuText += `• Grilled Salmon - ₹1200\n`;
    menuText += `• Beef Steak - ₹1500\n`;
    menuText += `• Vegetable Curry - ₹600\n\n`;
    
    menuText += `*Room Service:*\n`;
    menuText += `• Club Sandwich - ₹450\n`;
    menuText += `• Chicken Burger - ₹550\n`;
    menuText += `• Chocolate Lava Cake - ₹350\n\n`;
    
    menuText += `To order, send:\n"Room [number], [item name]"\n\nExample: "Room 101, 2 vegetable curry"`;
    
    await sendWhatsAppMessage(guestPhone, menuText, hotel);
    return;
  }
  
  // Check for cancel
  if (lowerMsg === 'cancel' || lowerMsg === 'reset') {
    guestConversations.delete(guestPhone);
    await sendWhatsAppMessage(guestPhone, "Order cancelled. Start over by sending 'Room [number], [items]'", hotel);
    return;
  }
  
  // Check for status
  if (lowerMsg === 'status' || lowerMsg.includes('my order') || lowerMsg.includes('order status')) {
    const orders = await loadOrders(hotel.id);
    const guestOrders = orders.filter(o => o.guestNumber === guestPhone && o.status !== 'Delivered' && o.status !== 'Cancelled');
    
    if (guestOrders.length === 0) {
      await sendWhatsAppMessage(guestPhone, "You don't have any active orders.", hotel);
      return;
    }
    
    const latestOrder = guestOrders[guestOrders.length - 1];
    const itemsText = latestOrder.items.map(i => `${i.quantity}x ${i.name}`).join(', ');
    
    await sendWhatsAppMessage(guestPhone,
      `📦 *Order Status*\n\n` +
      `Order #${latestOrder.id}\n` +
      `Room: ${latestOrder.room}\n` +
      `Items: ${itemsText}\n` +
      `Status: ${latestOrder.status}\n` +
      `Total: ₹${latestOrder.total}`,
      hotel
    );
    return;
  }
  
  // Parse the message
  const { roomNumber, items, remainingText } = extractOrderDetails(message);
  
  console.log(`📊 Parsed: room=${roomNumber}, items=${items.length}, remaining="${remainingText}"`);
  
  // Update conversation state
  if (roomNumber) {
    conversation.room = roomNumber;
    conversation.step = 'got_room';
  }
  
  if (items.length > 0) {
    conversation.items = items;
    conversation.step = 'got_items';
  }
  
  // Check if we have complete order
  if (conversation.room && conversation.items.length > 0) {
    // Process the order
    await processOrder(guestPhone, conversation.room, conversation.items, hotel);
    
    // Clear conversation
    guestConversations.delete(guestPhone);
    return;
  }
  
  // Handle partial information
  if (conversation.room && conversation.items.length === 0) {
    // Has room but no items
    await sendWhatsAppMessage(guestPhone,
      `Got your room number: ${conversation.room}\n\n` +
      `What would you like to order?\n` +
      `Example: "2 vegetable curry" or "1 pizza and 1 coffee"\n\n` +
      `Type "menu" to see all options.`,
      hotel
    );
    guestConversations.set(guestPhone, conversation);
    return;
  }
  
  if (!conversation.room && conversation.items.length > 0) {
    // Has items but no room
    const itemsText = conversation.items.map(i => `${i.quantity}x ${i.name}`).join(', ');
    await sendWhatsAppMessage(guestPhone,
      `I see you want: ${itemsText}\n\n` +
      `Please provide your room number.\n` +
      `Example: "Room 101" or just "101"`,
      hotel
    );
    guestConversations.set(guestPhone, conversation);
    return;
  }
  
  // Check if it's just a room number
  if (!roomNumber && !isNaN(parseInt(message.trim())) && message.trim().length >= 2) {
    const room = message.trim();
    conversation.room = room;
    conversation.step = 'got_room';
    guestConversations.set(guestPhone, conversation);
    
    await sendWhatsAppMessage(guestPhone,
      `Got your room number: ${room}\n\n` +
      `What would you like to order?\n` +
      `Example: "2 vegetable curry" or "1 pizza and 1 coffee"\n\n` +
      `Type "menu" to see all options.`,
      hotel
    );
    return;
  }
  
  // Check if it's just items (without room in the message)
  if (items.length > 0 && !roomNumber) {
    conversation.items = items;
    conversation.step = 'got_items';
    guestConversations.set(guestPhone, conversation);
    
    const itemsText = items.map(i => `${i.quantity}x ${i.name}`).join(', ');
    await sendWhatsAppMessage(guestPhone,
      `I see you want: ${itemsText}\n\n` +
      `Please provide your room number.\n` +
      `Example: "Room 101" or just "101"`,
      hotel
    );
    return;
  }
  
  // Default response
  guestConversations.delete(guestPhone); // Reset conversation
  
  await sendWhatsAppMessage(guestPhone,
    `I'm here to help at ${hotel.name}! 🏨\n\n` +
    `To place an order, please include:\n` +
    `1. Your room number\n` +
    `2. What you'd like to order\n\n` +
    `*Example:* "Room 101, 2 vegetable curry"\n\n` +
    `You can also:\n` +
    `• Type "menu" to see options\n` +
    `• Type "status" to check order\n` +
    `• Type "cancel" to reset`,
    hotel
  );
}

async function processOrder(guestPhone, roomNumber, items, hotel) {
  const orderId = Date.now();
  
  // Calculate total
  const total = items.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  
  const order = {
    id: orderId,
    room: roomNumber,
    items: items.map(item => ({
      name: item.name,
      price: item.price,
      quantity: item.quantity,
      subtotal: item.price * item.quantity
    })),
    total: total,
    guestNumber: guestPhone,
    status: 'Pending',
    timestamp: new Date(),
    hotelId: hotel.id,
    updatedAt: new Date()
  };
  
  // Save order to database
  const saved = await saveOrder(order);
  if (!saved) {
    console.error(`❌ Failed to save order #${orderId} to database`);
    return;
  }
  
  // Send confirmation to guest
  const itemSummary = items.map(item => 
    `${item.quantity}x ${item.name} - ₹${item.price * item.quantity}`
  ).join('\n');
  
  await sendWhatsAppMessage(guestPhone,
    `✅ *Order Received!*\n\n` +
    `Order #${orderId}\n` +
    `🏨 Room: ${roomNumber}\n` +
    `🍽 Items:\n${itemSummary}\n` +
    `💵 Total: ₹${total}\n\n` +
    `We'll notify you when your order is confirmed!`,
    hotel
  );
  
  // Notify hotel admin via WhatsApp
  const adminMessage = 
    `📢 *NEW ORDER #${orderId}*\n\n` +
    `🏨 Room: ${roomNumber}\n` +
    `📞 Guest: ${guestPhone}\n` +
    `🍽 Items:\n${items.map(i => `• ${i.quantity}x ${i.name}`).join('\n')}\n` +
    `💵 Total: ₹${total}\n\n` +
    `Status: Pending\n` +
    `Time: ${new Date().toLocaleTimeString()}`;
  
  await sendWhatsAppMessage(hotel.whatsappNumber, adminMessage, hotel);
  
  console.log(`✅ Order #${orderId} placed for hotel ${hotel.name}`);
  console.log(`📊 Order details: Room ${roomNumber}, Items:`, items);
}

// ====== ADMIN API ENDPOINTS (WITH NO SESSION EXPIRY) ======
app.post('/api/admin/login', (req, res) => {
  const { hotelId, password } = req.body;
  
  const hotel = getHotelById(hotelId);
  if (!hotel) {
    return res.status(404).json({ error: 'Hotel not found' });
  }
  
  if (password !== hotel.adminPassword) {
    return res.status(401).json({ error: 'Invalid password' });
  }
  
  // Create session (NEVER expires)
  const token = crypto.randomBytes(32).toString('hex');
  activeSessions[token] = {
    hotelId: hotel.id,
    timestamp: Date.now(),
  };
  
  console.log(`🔑 New session created for hotel ${hotel.name}, token: ${token.substring(0, 10)}...`);
  
  res.json({
    success: true,
    token: token,
    hotel: {
      id: hotel.id,
      name: hotel.name,
      whatsappNumber: hotel.whatsappNumber,
      whatsappInstanceId: hotel.whatsappInstanceId,
      whatsappApiKey: hotel.whatsappApiKey ? '***' + hotel.whatsappApiKey.slice(-4) : null
    }
  });
});

app.post('/api/admin/validate', (req, res) => {
  const { token } = req.body;
  
  console.log(`🔍 Validating token: ${token ? token.substring(0, 10) + '...' : 'none'}`);
  
  if (!token) {
    return res.status(401).json({ error: 'No token provided' });
  }
  
  if (!activeSessions[token]) {
    console.log(`❌ Invalid token: ${token.substring(0, 10)}...`);
    return res.status(401).json({ error: 'Invalid session token' });
  }
  
  const session = activeSessions[token];
  const hotel = getHotelById(session.hotelId);
  
  if (!hotel) {
    delete activeSessions[token];
    return res.status(404).json({ error: 'Hotel not found' });
  }
  
  console.log(`✅ Valid session for hotel ${hotel.name}`);
  
  res.json({
    valid: true,
    hotel: {
      id: hotel.id,
      name: hotel.name,
      whatsappNumber: hotel.whatsappNumber,
      whatsappInstanceId: hotel.whatsappInstanceId,
      whatsappApiKey: hotel.whatsappApiKey ? '***' + hotel.whatsappApiKey.slice(-4) : null
    }
  });
});

app.get('/api/admin/orders', async (req, res) => {
  const token = req.headers['x-auth-token'];
  
  if (!token || !activeSessions[token]) {
    return res.status(401).json({ error: 'Invalid session' });
  }
  
  const session = activeSessions[token];
  const orders = await loadOrders(session.hotelId);
  
  res.json(orders);
});

app.post('/api/admin/orders/:id/status', async (req, res) => {
  const token = req.headers['x-auth-token'];
  
  if (!token || !activeSessions[token]) {
    return res.status(401).json({ error: 'Invalid session' });
  }
  
  const session = activeSessions[token];
  const orderId = parseInt(req.params.id);
  const { status } = req.body;
  
  const validStatuses = ['Pending', 'Confirmed', 'Preparing', 'Delivered', 'Cancelled'];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  
  let orders = await loadOrders(session.hotelId);
  const orderIndex = orders.findIndex(o => o.id === orderId);
  
  if (orderIndex === -1) {
    return res.status(404).json({ error: 'Order not found' });
  }
  
  const oldStatus = orders[orderIndex].status;
  orders[orderIndex].status = status;
  orders[orderIndex].updatedAt = new Date().toISOString();
  
  // Save to database
  const saved = await saveOrder(orders[orderIndex]);
  if (!saved) {
    return res.status(500).json({ error: 'Failed to update order in database' });
  }
  
  // Notify guest about status change
  const order = orders[orderIndex];
  const hotel = getHotelById(session.hotelId);
  
  if (order.guestNumber && oldStatus !== status) {
    let message = '';
    const itemsText = order.items.map(i => `${i.quantity}x ${i.name}`).join(', ');
    
    switch (status) {
      case 'Confirmed':
        message = `✅ Order #${orderId} has been *confirmed* and is being prepared!\n\nItems: ${itemsText}\nTotal: ₹${order.total}\n\nThank you for ordering!`;
        break;
      case 'Preparing':
        message = `👨‍🍳 Your order #${orderId} is now being prepared! It will be delivered to Room ${order.room} soon.`;
        break;
      case 'Delivered':
        message = `🎉 Order #${orderId} has been *delivered* to your room! Enjoy your meal! 🍽️\n\nItems: ${itemsText}\nTotal: ₹${order.total}`;
        break;
      case 'Cancelled':
        message = `❌ Order #${orderId} has been *cancelled*. Please contact reception if you have any questions.\n\nItems: ${itemsText}`;
        break;
    }
    
    if (message) {
      try {
        await sendWhatsAppMessage(order.guestNumber, message, hotel);
        console.log(`📱 Status update sent to guest ${order.guestNumber}: ${status}`);
      } catch (error) {
        console.error('Failed to send status update to guest:', error);
      }
    }
  }
  
  res.json({ success: true, order: orders[orderIndex] });
});

app.delete('/api/admin/orders/:id', async (req, res) => {
  const token = req.headers['x-auth-token'];
  
  if (!token || !activeSessions[token]) {
    return res.status(401).json({ error: 'Invalid session' });
  }
  
  const session = activeSessions[token];
  const orderId = parseInt(req.params.id);
  
  const deleted = await deleteOrder(orderId, session.hotelId);
  if (!deleted) {
    return res.status(404).json({ error: 'Order not found' });
  }
  
  res.json({ success: true, message: 'Order deleted' });
});

app.post('/api/admin/cleanup', async (req, res) => {
  const token = req.headers['x-auth-token'];
  
  if (!token || !activeSessions[token]) {
    return res.status(401).json({ error: 'Invalid session' });
  }
  
  const session = activeSessions[token];
  const { statuses } = req.body;
  
  let orders = await loadOrders(session.hotelId);
  const originalCount = orders.length;
  const filteredOrders = orders.filter(o => !statuses.includes(o.status));
  
  // Delete filtered orders from database
  if (isConnected) {
    try {
      await Order.deleteMany({ 
        hotelId: session.hotelId, 
        status: { $in: statuses } 
      });
    } catch (err) {
      console.error('Failed to delete orders from DB:', err);
      return res.status(500).json({ error: 'Failed to cleanup orders' });
    }
  } else {
    // Fallback to file storage
    const filePath = path.join(__dirname, 'data', `orders_${session.hotelId}.json`);
    try {
      fs.writeFileSync(filePath, JSON.stringify(filteredOrders, null, 2));
    } catch (err) {
      console.error('Failed to cleanup orders:', err);
      return res.status(500).json({ error: 'Failed to cleanup orders' });
    }
  }
  
  res.json({ 
    success: true, 
    message: `Cleaned up ${originalCount - filteredOrders.length} orders` 
  });
});

// ====== HOTEL MANAGEMENT ======
app.get('/api/hotels', async (req, res) => {
  res.json(hotels.map(h => ({
    id: h.id,
    name: h.name,
    whatsappNumber: h.whatsappNumber,
    whatsappInstanceId: h.whatsappInstanceId,
    whatsappApiKey: h.whatsappApiKey ? '***' + h.whatsappApiKey.slice(-4) : null,
    createdAt: h.createdAt,
    adminUsername: h.adminUsername,
    isConfigured: !!(h.whatsappApiKey && h.whatsappInstanceId)
  })));
});

app.put('/api/hotels/:id', async (req, res) => {
  const hotelId = req.params.id;
  const { name, whatsappNumber, adminPassword, whatsappInstanceId, whatsappApiKey } = req.body;
  
  const hotelIndex = hotels.findIndex(h => h.id === hotelId);
  if (hotelIndex === -1) {
    return res.status(404).json({ error: 'Hotel not found' });
  }
  
  if (name) hotels[hotelIndex].name = name;
  if (whatsappNumber) hotels[hotelIndex].whatsappNumber = whatsappNumber;
  if (adminPassword) hotels[hotelIndex].adminPassword = adminPassword;
  if (whatsappInstanceId !== undefined) hotels[hotelIndex].whatsappInstanceId = whatsappInstanceId;
  if (whatsappApiKey !== undefined) hotels[hotelIndex].whatsappApiKey = whatsappApiKey;
  
  // Save to database
  const saved = await saveHotel(hotels[hotelIndex]);
  if (!saved) {
    return res.status(500).json({ error: 'Failed to update hotel in database' });
  }
  
  res.json({ success: true, hotel: hotels[hotelIndex] });
});

app.delete('/api/hotels/:id', async (req, res) => {
  const hotelId = req.params.id;
  
  const hotelIndex = hotels.findIndex(h => h.id === hotelId);
  if (hotelIndex === -1) {
    return res.status(404).json({ error: 'Hotel not found' });
  }
  
  // Delete from database
  const deleted = await deleteHotel(hotelId);
  if (!deleted) {
    return res.status(500).json({ error: 'Failed to delete hotel from database' });
  }
  
  hotels.splice(hotelIndex, 1);
  
  res.json({ success: true, message: 'Hotel deleted' });
});

// Serve login page
app.get('/admin', (req, res) => {
  res.redirect('/admin/login.html');
});

app.get('/admin/login.html', (req, res) => {
  const loginPage = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Hotel Admin Login</title>
  <style>
    body {
      font-family: Arial, sans-serif;
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      display: flex;
      justify-content: center;
      align-items: center;
      height: 100vh;
      margin: 0;
    }
    .login-container {
      background: white;
      padding: 40px;
      border-radius: 15px;
      box-shadow: 0 20px 40px rgba(0,0,0,0.2);
      width: 100%;
      max-width: 400px;
    }
    h2 {
      text-align: center;
      color: #333;
      margin-bottom: 30px;
    }
    .form-group {
      margin-bottom: 20px;
    }
    label {
      display: block;
      margin-bottom: 5px;
      color: #555;
      font-weight: bold;
    }
    input, select {
      width: 100%;
      padding: 12px;
      border: 1px solid #ddd;
      border-radius: 8px;
      font-size: 16px;
      box-sizing: border-box;
    }
    button {
      width: 100%;
      padding: 14px;
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      color: white;
      border: none;
      border-radius: 8px;
      font-size: 16px;
      font-weight: bold;
      cursor: pointer;
      transition: transform 0.2s;
    }
    button:hover {
      transform: translateY(-2px);
    }
    .error {
      color: #e74c3c;
      text-align: center;
      margin-top: 10px;
      display: none;
    }
    .success {
      color: #27ae60;
      text-align: center;
      margin-top: 10px;
      display: none;
    }
    .hotel-select {
      margin-bottom: 20px;
    }
  </style>
</head>
<body>
  <div class="login-container">
    <h2>🏨 Hotel Admin Login</h2>
    
    <div class="hotel-select">
      <label>Select Hotel</label>
      <select id="hotelSelect">
        <option value="">-- Select Hotel --</option>
      </select>
    </div>
    
    <div class="form-group">
      <label for="hotelId">Hotel ID</label>
      <input type="text" id="hotelId" placeholder="Enter Hotel ID" required>
    </div>
    
    <div class="form-group">
      <label for="password">Admin Password</label>
      <input type="password" id="password" placeholder="Enter Password" required>
    </div>
    
    <button onclick="login()">Login</button>
    
    <div id="error" class="error"></div>
    <div id="success" class="success"></div>
    
  </div>

  <script>
    // Load available hotels
    async function loadHotels() {
      try {
        const response = await fetch('/api/hotels');
        const hotels = await response.json();
        
        const select = document.getElementById('hotelSelect');
        hotels.forEach(hotel => {
          const option = document.createElement('option');
          option.value = hotel.id;
          let status = hotel.isConfigured ? '✅' : '⚠️';
          option.textContent = \`\${status} \${hotel.name} (\${hotel.whatsappNumber})\`;
          select.appendChild(option);
        });
        
        // When hotel is selected from dropdown, fill the ID field
        select.addEventListener('change', function() {
          if (this.value) {
            document.getElementById('hotelId').value = this.value;
          }
        });
      } catch (error) {
        console.error('Failed to load hotels:', error);
      }
    }
    
    async function login() {
      const hotelId = document.getElementById('hotelId').value;
      const password = document.getElementById('password').value;
      const errorDiv = document.getElementById('error');
      const successDiv = document.getElementById('success');
      
      errorDiv.style.display = 'none';
      successDiv.style.display = 'none';
      
      if (!hotelId || !password) {
        errorDiv.textContent = 'Please fill in all fields';
        errorDiv.style.display = 'block';
        return;
      }
      
      try {
        const response = await fetch('/api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hotelId, password })
        });
        
        const data = await response.json();
        
        if (data.success) {
          // Store token in localStorage (never expires)
          localStorage.setItem('hotelToken', data.token);
          localStorage.setItem('hotelData', JSON.stringify(data.hotel));
          
          successDiv.textContent = 'Login successful! Redirecting...';
          successDiv.style.display = 'block';
          
          // Redirect to dashboard
          setTimeout(() => {
            window.location.href = '/admin/dashboard.html';
          }, 1000);
        } else {
          errorDiv.textContent = data.error || 'Login failed';
          errorDiv.style.display = 'block';
        }
      } catch (error) {
        errorDiv.textContent = 'Network error. Please try again.';
        errorDiv.style.display = 'block';
      }
    }
    
    // Enter key to login
    document.addEventListener('keypress', function(e) {
      if (e.key === 'Enter') {
        login();
      }
    });
    
    // Load hotels on page load
    loadHotels();
  </script>
</body>
</html>`;
  
  res.send(loginPage);
});

// Serve dashboard page
app.get('/admin/dashboard.html', (req, res) => {
  const dashboard = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Hotel Dashboard</title>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <style>
    :root {
      --primary: #3b82f6;
      --success: #22c55e;
      --warning: #f59e0b;
      --danger: #e74c3c;
      --dark: #2d3748;
      --light: #f7fafc;
    }
    
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif;
      background: var(--light);
      color: var(--dark);
    }
    
    .header {
      background: white;
      padding: 1rem 2rem;
      box-shadow: 0 2px 10px rgba(0,0,0,0.1);
      display: flex;
      justify-content: space-between;
      align-items: center;
      position: sticky;
      top: 0;
      z-index: 100;
    }
    
    .hotel-info {
      display: flex;
      align-items: center;
      gap: 1rem;
    }
    
    .hotel-icon {
      font-size: 2rem;
      color: var(--primary);
    }
    
    .hotel-details h1 {
      font-size: 1.5rem;
      margin-bottom: 0.25rem;
    }
    
    .hotel-details .whatsapp {
      color: #666;
      font-size: 0.9rem;
    }
    
    .controls {
      display: flex;
      gap: 0.5rem;
    }
    
    .btn {
      padding: 0.5rem 1rem;
      border: none;
      border-radius: 8px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      transition: all 0.2s;
    }
    
    .btn-primary {
      background: var(--primary);
      color: white;
    }
    
    .btn-success {
      background: var(--success);
      color: white;
    }
    
    .btn-danger {
      background: var(--danger);
      color: white;
    }
    
    .btn-warning {
      background: var(--warning);
      color: white;
    }
    
    .btn:hover {
      transform: translateY(-2px);
      box-shadow: 0 4px 12px rgba(0,0,0,0.15);
    }
    
    .container {
      max-width: 1400px;
      margin: 0 auto;
      padding: 2rem;
    }
    
    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 1rem;
      margin-bottom: 2rem;
    }
    
    .stat-card {
      background: white;
      padding: 1.5rem;
      border-radius: 12px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.1);
      text-align: center;
    }
    
    .stat-number {
      font-size: 2.5rem;
      font-weight: bold;
      margin-bottom: 0.5rem;
    }
    
    .stat-pending { color: var(--warning); }
    .stat-confirmed { color: var(--primary); }
    .stat-delivered { color: var(--success); }
    .stat-cancelled { color: var(--danger); }
    
    .filters {
      background: white;
      padding: 1.5rem;
      border-radius: 12px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.1);
      margin-bottom: 2rem;
      display: flex;
      gap: 1rem;
      flex-wrap: wrap;
      align-items: center;
    }
    
    .filter-group {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    
    select, input {
      padding: 0.75rem;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      font-size: 1rem;
    }
    
    #orderList {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(400px, 1fr));
      gap: 1.5rem;
    }
    
    .order-card {
      background: white;
      border-radius: 12px;
      padding: 1.5rem;
      box-shadow: 0 4px 12px rgba(0,0,0,0.1);
      transition: all 0.3s;
      border-left: 5px solid transparent;
    }
    
    .order-card:hover {
      transform: translateY(-4px);
      box-shadow: 0 8px 20px rgba(0,0,0,0.15);
    }
    
    .order-card.pending { border-left-color: var(--warning); }
    .order-card.confirmed { border-left-color: var(--primary); }
    .order-card.preparing { border-left-color: #8b5cf6; }
    .order-card.delivered { border-left-color: var(--success); }
    .order-card.cancelled { border-left-color: var(--danger); }
    
    .order-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 1rem;
    }
    
    .order-id {
      font-size: 0.9rem;
      color: #666;
      background: #f1f5f9;
      padding: 0.25rem 0.75rem;
      border-radius: 20px;
    }
    
    .room-number {
      font-size: 1.5rem;
      font-weight: bold;
      color: var(--dark);
    }
    
    .order-meta {
      margin-bottom: 1rem;
    }
    
    .meta-item {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin-bottom: 0.5rem;
      color: #666;
    }
    
    .items-list {
      margin: 1rem 0;
      padding-left: 1.5rem;
    }
    
    .items-list li {
      margin-bottom: 0.5rem;
      padding-bottom: 0.5rem;
      border-bottom: 1px solid #f1f5f9;
    }
    
    .items-list li:last-child {
      border-bottom: none;
    }
    
    .order-actions {
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
      margin-top: 1rem;
    }
    
    .status-badge {
      display: inline-block;
      padding: 0.25rem 0.75rem;
      border-radius: 20px;
      font-size: 0.85rem;
      font-weight: 600;
    }
    
    .status-pending { background: #fef3c7; color: #92400e; }
    .status-confirmed { background: #dbeafe; color: #1e40af; }
    .status-preparing { background: #e9d5ff; color: #6d28d9; }
    .status-delivered { background: #dcfce7; color: #166534; }
    .status-cancelled { background: #fee2e2; color: #991b1b; }
    
    .notification {
      position: fixed;
      top: 20px;
      right: 20px;
      padding: 1rem 1.5rem;
      background: white;
      border-radius: 8px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.2);
      display: flex;
      align-items: center;
      gap: 0.75rem;
      z-index: 1000;
      animation: slideIn 0.3s;
    }
    
    @keyframes slideIn {
      from { transform: translateX(100px); opacity: 0; }
      to { transform: translateX(0); opacity: 1; }
    }
    
    .notification.success { border-left: 4px solid var(--success); }
    .notification.error { border-left: 4px solid var(--danger); }
    .notification.warning { border-left: 4px solid var(--warning); }
    
    @media (max-width: 768px) {
      .header {
        flex-direction: column;
        gap: 1rem;
        text-align: center;
      }
      
      .controls {
        width: 100%;
        justify-content: center;
      }
      
      #orderList {
        grid-template-columns: 1fr;
      }
      
      .filters {
        flex-direction: column;
      }
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="hotel-info">
      <div class="hotel-icon">
        <i class="fas fa-hotel"></i>
      </div>
      <div class="hotel-details">
        <h1 id="hotelName">Loading...</h1>
        <div class="whatsapp" id="hotelWhatsApp"></div>
        <div style="font-size: 0.8rem; color: #666;" id="hotelConfigStatus"></div>
      </div>
    </div>
    
    <div class="controls">
      <button class="btn btn-success" onclick="loadOrders()">
        <i class="fas fa-sync-alt"></i> Refresh
      </button>
      <button class="btn btn-primary" onclick="exportOrders()">
        <i class="fas fa-file-export"></i> Export CSV
      </button>
      <button class="btn btn-warning" onclick="configureWhatsApp()">
        <i class="fab fa-whatsapp"></i> Configure WhatsApp
      </button>
      <button class="btn btn-danger" onclick="logout()">
        <i class="fas fa-sign-out-alt"></i> Logout
      </button>
    </div>
  </div>
  
  <div class="container">
    <div class="stats">
      <div class="stat-card">
        <div class="stat-number stat-pending" id="countPending">0</div>
        <div>Pending Orders</div>
      </div>
      <div class="stat-card">
        <div class="stat-number stat-confirmed" id="countConfirmed">0</div>
        <div>Confirmed</div>
      </div>
      <div class="stat-card">
        <div class="stat-number stat-delivered" id="countDelivered">0</div>
        <div>Delivered</div>
      </div>
      <div class="stat-card">
        <div class="stat-number stat-cancelled" id="countCancelled">0</div>
        <div>Cancelled</div>
      </div>
    </div>
    
    <div class="filters">
      <div class="filter-group">
        <label>Filter by Status</label>
        <select id="statusFilter" onchange="loadOrders()">
          <option value="all">All Orders</option>
          <option value="Pending">Pending</option>
          <option value="Confirmed">Confirmed</option>
          <option value="Preparing">Preparing</option>
          <option value="Delivered">Delivered</option>
          <option value="Cancelled">Cancelled</option>
        </select>
      </div>
      
      <div class="filter-group" style="flex: 1;">
        <label>Search</label>
        <input type="text" id="searchInput" placeholder="Search by room, guest, or items..." oninput="loadOrders()">
      </div>
      
      <div class="filter-group">
        <label>Sort by</label>
        <select id="sortBy" onchange="loadOrders()">
          <option value="newest">Newest First</option>
          <option value="oldest">Oldest First</option>
          <option value="room">Room Number</option>
        </select>
      </div>
    </div>
    
    <div id="orderList">
      Loading orders...
    </div>
  </div>
  
  <!-- WhatsApp Configuration Modal -->
  <div id="whatsappModal" style="display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 1000; align-items: center; justify-content: center;">
    <div style="background: white; padding: 2rem; border-radius: 12px; width: 90%; max-width: 500px;">
      <h2><i class="fab fa-whatsapp" style="color: #25D366;"></i> Configure WhatsApp</h2>
      <p style="margin: 1rem 0; color: #666;">To connect this hotel to WhatsApp, you need to provide:</p>
      
      <div style="margin: 1.5rem 0;">
        <label style="display: block; margin-bottom: 0.5rem; font-weight: bold;">WhatsApp Instance ID</label>
        <input type="text" id="instanceIdInput" placeholder="Enter instance ID" style="width: 100%; padding: 0.75rem; border: 1px solid #ddd; border-radius: 8px; margin-bottom: 1rem;">
        
        <label style="display: block; margin-bottom: 0.5rem; font-weight: bold;">WhatsApp API Key</label>
        <input type="text" id="apiKeyInput" placeholder="Enter API key" style="width: 100%; padding: 0.75rem; border: 1px solid #ddd; border-radius: 8px;">
        
        <p style="margin-top: 1rem; font-size: 0.9rem; color: #666; background: #f9f9f9; padding: 1rem; border-radius: 8px;">
          <strong>How to get these:</strong><br>
          1. Go to <a href="https://wasenderapi.com" target="_blank">WasenderAPI.com</a><br>
          2. Create an account and add a WhatsApp number<br>
          3. Get the Instance ID and API Key from your dashboard<br>
          4. Set webhook URL to: <code id="webhookUrl"></code>
        </p>
      </div>
      
      <div style="display: flex; gap: 0.5rem; justify-content: flex-end;">
        <button class="btn" onclick="closeWhatsAppModal()" style="background: #6b7280; color: white;">Cancel</button>
        <button class="btn btn-success" onclick="saveWhatsAppConfig()">Save Configuration</button>
      </div>
    </div>
  </div>
  
  <audio id="notificationSound" preload="auto">
    <source src="https://assets.mixkit.co/sfx/preview/mixkit-correct-answer-tone-2870.mp3" type="audio/mpeg">
  </audio>

  <script>
    let token = localStorage.getItem('hotelToken');
    let hotelData = JSON.parse(localStorage.getItem('hotelData') || '{}');
    let allOrders = [];
    let pendingOrderIds = new Set();
    
    // Check authentication
    async function checkAuth() {
      if (!token) {
        window.location.href = '/admin/login.html';
        return;
      }
      
      try {
        const response = await fetch('/api/admin/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token })
        });
        
        const data = await response.json();
        
        if (!data.valid) {
          localStorage.removeItem('hotelToken');
          localStorage.removeItem('hotelData');
          window.location.href = '/admin/login.html';
          return;
        }
        
        // Update hotel info
        document.getElementById('hotelName').textContent = hotelData.name || 'Hotel Dashboard';
        document.getElementById('hotelWhatsApp').textContent = \`WhatsApp: \${hotelData.whatsappNumber || ''}\`;
        
        // Show configuration status
        const configStatus = document.getElementById('hotelConfigStatus');
        if (hotelData.whatsappApiKey && hotelData.whatsappInstanceId) {
          configStatus.innerHTML = '<span style="color: green;">✅ WhatsApp Connected</span>';
        } else {
          configStatus.innerHTML = '<span style="color: orange;">⚠️ WhatsApp Not Configured</span>';
        }
        
        // Set webhook URL in modal
        document.getElementById('webhookUrl').textContent = window.location.origin + '/webhook';
        
        // Load orders
        loadOrders();
      } catch (error) {
        console.error('Auth check failed:', error);
        window.location.href = '/admin/login.html';
      }
    }
    
    // Show notification
    function showNotification(message, type = 'success') {
      const notification = document.createElement('div');
      notification.className = \`notification \${type}\`;
      notification.innerHTML = \`
        <i class="fas fa-\${type === 'success' ? 'check-circle' : 'exclamation-circle'}"></i>
        <span>\${message}</span>
      \`;
      
      document.body.appendChild(notification);
      
      setTimeout(() => {
        notification.remove();
      }, 3000);
    }
    
    // Load orders
    async function loadOrders() {
      try {
        const response = await fetch('/api/admin/orders', {
          headers: { 'X-Auth-Token': token }
        });
        
        if (response.status === 401) {
          localStorage.removeItem('hotelToken');
          localStorage.removeItem('hotelData');
          window.location.href = '/admin/login.html';
          return;
        }
        
        allOrders = await response.json();
        renderOrders();
        
        // Check for new pending orders
        const newPendingIds = new Set(
          allOrders.filter(o => o.status === 'Pending').map(o => o.id)
        );
        
        const newOrders = [...newPendingIds].filter(id => !pendingOrderIds.has(id));
        if (newOrders.length > 0) {
          // Play sound
          document.getElementById('notificationSound').play().catch(() => {});
          
          // Show notification
          showNotification(\`\${newOrders.length} new order(s) received!\`, 'warning');
        }
        
        pendingOrderIds = newPendingIds;
      } catch (error) {
        console.error('Failed to load orders:', error);
        document.getElementById('orderList').innerHTML = 
          '<div style="text-align: center; padding: 2rem; color: #666;">Failed to load orders. Please try again.</div>';
      }
    }
    
    // Render orders
    function renderOrders() {
      const filter = document.getElementById('statusFilter').value;
      const search = document.getElementById('searchInput').value.toLowerCase();
      const sortBy = document.getElementById('sortBy').value;
      
      let filtered = filter === 'all' 
        ? allOrders 
        : allOrders.filter(o => o.status === filter);
      
      if (search) {
        filtered = filtered.filter(o => 
          o.room.toLowerCase().includes(search) ||
          (o.guestNumber && o.guestNumber.toLowerCase().includes(search)) ||
          o.items.some(item => item.name.toLowerCase().includes(search))
        );
      }
      
      // Sort
      switch(sortBy) {
        case 'oldest':
          filtered.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
          break;
        case 'room':
          filtered.sort((a, b) => a.room.localeCompare(b.room));
          break;
        default:
          filtered.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      }
      
      // Update stats
      updateStats();
      
      const container = document.getElementById('orderList');
      
      if (filtered.length === 0) {
        container.innerHTML = '<div style="text-align: center; padding: 3rem; color: #666; font-size: 1.2rem;">No orders found</div>';
        return;
      }
      
      container.innerHTML = '';
      
      filtered.forEach(order => {
        const orderCard = createOrderCard(order);
        container.appendChild(orderCard);
      });
    }
    
    // Create order card
    function createOrderCard(order) {
      const div = document.createElement('div');
      div.className = \`order-card \${order.status.toLowerCase()}\`;
      
      const timeAgo = getTimeAgo(new Date(order.timestamp));
      const itemsTotal = order.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);
      
      div.innerHTML = \`
        <div class="order-header">
          <div class="room-number">Room \${order.room}</div>
          <div class="order-id">#\${order.id}</div>
        </div>
        
        <div class="order-meta">
          <div class="meta-item">
            <i class="fas fa-user"></i>
            <span>\${order.guestNumber}</span>
          </div>
          <div class="meta-item">
            <i class="fas fa-clock"></i>
            <span>\${timeAgo}</span>
          </div>
          <div class="meta-item">
            <i class="fas fa-rupee-sign"></i>
            <span>Total: ₹\${itemsTotal}</span>
          </div>
        </div>
        
        <div class="meta-item">
          <i class="fas fa-utensils"></i>
          <strong>Order Items:</strong>
        </div>
        <ul class="items-list">
          \${order.items.map(item => \`
            <li>\${item.quantity}x \${item.name} - ₹\${item.price * item.quantity}</li>
          \`).join('')}
        </ul>
        
        <div class="meta-item">
          <i class="fas fa-info-circle"></i>
          <span class="status-badge status-\${order.status.toLowerCase()}">\${order.status}</span>
        </div>
        
        <div class="order-actions">
          \${order.status === 'Pending' ? \`
            <button class="btn btn-primary" onclick="updateOrderStatus(\${order.id}, 'Confirmed')">
              <i class="fas fa-check"></i> Confirm
            </button>
            <button class="btn btn-success" onclick="updateOrderStatus(\${order.id}, 'Preparing')">
              <i class="fas fa-fire"></i> Start Prep
            </button>
            <button class="btn btn-warning" onclick="updateOrderStatus(\${order.id}, 'Delivered')">
              <i class="fas fa-check-double"></i> Mark Delivered
            </button>
            <button class="btn btn-danger" onclick="updateOrderStatus(\${order.id}, 'Cancelled')">
              <i class="fas fa-times"></i> Cancel
            </button>
          \` : order.status === 'Confirmed' ? \`
            <button class="btn btn-success" onclick="updateOrderStatus(\${order.id}, 'Preparing')">
              <i class="fas fa-fire"></i> Start Prep
            </button>
            <button class="btn btn-warning" onclick="updateOrderStatus(\${order.id}, 'Delivered')">
              <i class="fas fa-check-double"></i> Mark Delivered
            </button>
            <button class="btn btn-danger" onclick="updateOrderStatus(\${order.id}, 'Cancelled')">
              <i class="fas fa-times"></i> Cancel
            </button>
          \` : order.status === 'Preparing' ? \`
            <button class="btn btn-warning" onclick="updateOrderStatus(\${order.id}, 'Delivered')">
              <i class="fas fa-check-double"></i> Mark Delivered
            </button>
          \` : ''}
          
          <button class="btn" onclick="deleteOrder(\${order.id})" style="background: #6b7280; color: white;">
            <i class="fas fa-trash"></i> Delete
          </button>
        </div>
      \`;
      
      return div;
    }
    
    // Update order status
    async function updateOrderStatus(orderId, status) {
      try {
        const response = await fetch(\`/api/admin/orders/\${orderId}/status\`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Auth-Token': token
          },
          body: JSON.stringify({ status })
        });
        
        if (!response.ok) {
          const errorData = await response.json();
          showNotification(errorData.error || 'Failed to update order', 'error');
          return;
        }
        
        const data = await response.json();
        
        if (data.success) {
          showNotification(\`Order #\${orderId} updated to \${status}\`, 'success');
          await loadOrders(); // Reload orders to show updated status
        } else {
          showNotification(data.error || 'Failed to update order', 'error');
        }
      } catch (error) {
        console.error('Update order error:', error);
        showNotification('Network error. Please try again.', 'error');
      }
    }
    
    // Delete order
    async function deleteOrder(orderId) {
      if (!confirm('Are you sure you want to delete this order?')) return;
      
      try {
        const response = await fetch(\`/api/admin/orders/\${orderId}\`, {
          method: 'DELETE',
          headers: { 'X-Auth-Token': token }
        });
        
        if (response.ok) {
          showNotification('Order deleted successfully', 'success');
          await loadOrders();
        } else {
          showNotification('Failed to delete order', 'error');
        }
      } catch (error) {
        showNotification('Network error', 'error');
      }
    }
    
    // Export orders to CSV
    function exportOrders() {
      const rows = [['ID', 'Room', 'Guest', 'Items', 'Total', 'Status', 'Time']];
      
      allOrders.forEach(order => {
        const items = order.items.map(item => \`\${item.quantity}x \${item.name}\`).join('; ');
        rows.push([
          order.id,
          order.room,
          order.guestNumber,
          items,
          \`₹\${order.total}\`,
          order.status,
          new Date(order.timestamp).toLocaleString()
        ]);
      });
      
      const csvContent = 'data:text/csv;charset=utf-8,' + rows.map(row => row.join(',')).join('\\n');
      const encodedUri = encodeURI(csvContent);
      const link = document.createElement('a');
      link.setAttribute('href', encodedUri);
      link.setAttribute('download', \`orders_\${hotelData.name}_\${new Date().toISOString().split('T')[0]}.csv\`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      showNotification('CSV exported successfully', 'success');
    }
    
    // Update stats
    function updateStats() {
      const counts = {
        Pending: 0,
        Confirmed: 0,
        Preparing: 0,
        Delivered: 0,
        Cancelled: 0
      };
      
      allOrders.forEach(order => {
        if (counts.hasOwnProperty(order.status)) {
          counts[order.status]++;
        }
      });
      
      document.getElementById('countPending').textContent = counts.Pending;
      document.getElementById('countConfirmed').textContent = counts.Confirmed;
      document.getElementById('countDelivered').textContent = counts.Delivered;
      document.getElementById('countCancelled').textContent = counts.Cancelled;
    }
    
    // Get time ago
    function getTimeAgo(date) {
      const seconds = Math.floor((new Date() - date) / 1000);
      
      if (seconds < 60) return 'just now';
      if (seconds < 3600) return Math.floor(seconds / 60) + ' minutes ago';
      if (seconds < 86400) return Math.floor(seconds / 3600) + ' hours ago';
      return Math.floor(seconds / 86400) + ' days ago';
    }
    
    // WhatsApp configuration
    function configureWhatsApp() {
      document.getElementById('whatsappModal').style.display = 'flex';
      
      // Pre-fill with existing values if any
      if (hotelData.whatsappInstanceId) {
        document.getElementById('instanceIdInput').value = hotelData.whatsappInstanceId;
      }
      if (hotelData.whatsappApiKey && hotelData.whatsappApiKey.startsWith('***')) {
        // Don't pre-fill masked API key
        document.getElementById('apiKeyInput').value = '';
      } else if (hotelData.whatsappApiKey) {
        document.getElementById('apiKeyInput').value = hotelData.whatsappApiKey;
      }
    }
    
    function closeWhatsAppModal() {
      document.getElementById('whatsappModal').style.display = 'none';
    }
    
    async function saveWhatsAppConfig() {
      const instanceId = document.getElementById('instanceIdInput').value;
      const apiKey = document.getElementById('apiKeyInput').value;
      
      if (!instanceId || !apiKey) {
        showNotification('Please fill in both fields', 'error');
        return;
      }
      
      try {
        const response = await fetch(\`/api/hotels/\${hotelData.id}\`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'X-Auth-Token': token
          },
          body: JSON.stringify({
            whatsappInstanceId: instanceId,
            whatsappApiKey: apiKey
          })
        });
        
        if (response.ok) {
          const data = await response.json();
          hotelData = data.hotel;
          localStorage.setItem('hotelData', JSON.stringify(hotelData));
          
          showNotification('WhatsApp configuration saved!', 'success');
          closeWhatsAppModal();
          
          // Update status display
          document.getElementById('hotelConfigStatus').innerHTML = '<span style="color: green;">✅ WhatsApp Connected</span>';
        } else {
          showNotification('Failed to save configuration', 'error');
        }
      } catch (error) {
        showNotification('Network error', 'error');
      }
    }
    
    // Logout
    function logout() {
      if (confirm('Are you sure you want to logout?')) {
        localStorage.removeItem('hotelToken');
        localStorage.removeItem('hotelData');
        window.location.href = '/admin/login.html';
      }
    }
    
    // Auto-refresh every 30 seconds
    setInterval(loadOrders, 30000);
    
    // Initialize
    checkAuth();
  </script>
</body>
</html>`;
  
  res.send(dashboard);
});

// ====== CREATE HOTEL PAGE ======
app.get('/create-hotel.html', (req, res) => {
  const createPage = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Create New Hotel</title>
  <style>
    body {
      font-family: Arial, sans-serif;
      background: #f0f2f5;
      display: flex;
      justify-content: center;
      align-items: center;
      min-height: 100vh;
      padding: 20px;
    }
    
    .container {
      background: white;
      padding: 40px;
      border-radius: 15px;
      box-shadow: 0 10px 30px rgba(0,0,0,0.1);
      width: 100%;
      max-width: 600px;
    }
    
    h2 {
      text-align: center;
      color: #333;
      margin-bottom: 30px;
    }
    
    .form-group {
      margin-bottom: 20px;
    }
    
    label {
      display: block;
      margin-bottom: 8px;
      color: #555;
      font-weight: bold;
    }
    
    input {
      width: 100%;
      padding: 12px;
      border: 1px solid #ddd;
      border-radius: 8px;
      font-size: 16px;
      box-sizing: border-box;
    }
    
    .form-section {
      background: #f9f9f9;
      padding: 20px;
      border-radius: 10px;
      margin-bottom: 20px;
    }
    
    .form-section h3 {
      margin-top: 0;
      color: #333;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    
    .form-section h3 i {
      color: #25D366;
    }
    
    button {
      width: 100%;
      padding: 14px;
      background: #4CAF50;
      color: white;
      border: none;
      border-radius: 8px;
      font-size: 16px;
      font-weight: bold;
      cursor: pointer;
      margin-top: 10px;
    }
    
    button:hover {
      background: #45a049;
    }
    
    .result {
      margin-top: 20px;
      padding: 15px;
      border-radius: 8px;
      display: none;
    }
    
    .success {
      background: #d4edda;
      color: #155724;
      border: 1px solid #c3e6cb;
    }
    
    .error {
      background: #f8d7da;
      color: #721c24;
      border: 1px solid #f5c6cb;
    }
    
    .credentials {
      background: #e8f4fd;
      padding: 15px;
      border-radius: 8px;
      margin-top: 20px;
      font-family: monospace;
    }
    
    .info-box {
      background: #e8f4fd;
      padding: 15px;
      border-radius: 8px;
      margin-bottom: 20px;
      font-size: 0.9rem;
    }
    
    .info-box ul {
      margin: 10px 0;
      padding-left: 20px;
    }
    
    .toggle-link {
      color: #4CAF50;
      cursor: pointer;
      text-decoration: underline;
      font-size: 0.9rem;
    }
  </style>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
</head>
<body>
  <div class="container">
    <h2><i class="fas fa-hotel"></i> Create New Hotel</h2>
    
    <div class="info-box">
      <strong>Step 1:</strong> First create a WhatsApp instance at <a href="https://wasenderapi.com" target="_blank">WasenderAPI.com</a><br>
      <strong>Step 2:</strong> Get your Instance ID and API Key from the dashboard<br>
      <strong>Step 3:</strong> Fill the form below<br>
      <strong>Step 4:</strong> Set webhook URL to: <code id="webhookUrl"></code>
    </div>
    
    <div class="form-section">
      <h3><i class="fas fa-hotel"></i> Hotel Information</h3>
      
      <div class="form-group">
        <label for="hotelName">Hotel Name</label>
        <input type="text" id="hotelName" placeholder="e.g., Grand Hotel">
      </div>
      
      <div class="form-group">
        <label for="whatsappNumber">WhatsApp Number (with country code)</label>
        <input type="text" id="whatsappNumber" placeholder="e.g., 919876543210" value="91">
      </div>
    </div>
    
    <div class="form-section">
      <h3><i class="fab fa-whatsapp" style="color: #25D366;"></i> WhatsApp Configuration</h3>
      
      <div class="form-group">
        <label for="whatsappInstanceId">WhatsApp Instance ID</label>
        <input type="text" id="whatsappInstanceId" placeholder="e.g., 54618">
      </div>
      
      <div class="form-group">
        <label for="whatsappApiKey">WhatsApp API Key</label>
        <input type="text" id="whatsappApiKey" placeholder="e.g., 32c92dc9762ca8913c3f53ce57c03819...">
      </div>
      
      <div style="text-align: center;">
        <span class="toggle-link" onclick="toggleWhatsAppHelp()">
          <i class="fas fa-question-circle"></i> Don't have WhatsApp credentials?
        </span>
      </div>
      
      <div id="whatsappHelp" style="display: none; margin-top: 15px; padding: 15px; background: white; border-radius: 8px; border: 1px solid #ddd;">
        <h4>How to get WhatsApp credentials:</h4>
        <ol>
          <li>Go to <a href="https://wasenderapi.com" target="_blank">WasenderAPI.com</a></li>
          <li>Create an account</li>
          <li>Add a WhatsApp number (you'll need to scan QR code)</li>
          <li>Get the Instance ID and API Key from your dashboard</li>
          <li>Set webhook URL to: <code id="webhookUrl2"></code></li>
        </ol>
        <p>You can create the hotel first without WhatsApp credentials and add them later in the dashboard.</p>
      </div>
    </div>
    
    <button onclick="createHotel()">Create Hotel</button>
    
    <div id="result" class="result"></div>
    
    <div style="text-align: center; margin-top: 20px; color: #666;">
      <a href="/admin/login.html" style="color: #4CAF50;">Go to Login</a>
    </div>
  </div>

  <script>
    // Set webhook URL
    const webhookUrl = window.location.origin + '/webhook';
    document.getElementById('webhookUrl').textContent = webhookUrl;
    document.getElementById('webhookUrl2').textContent = webhookUrl;
    
    function toggleWhatsAppHelp() {
      const helpDiv = document.getElementById('whatsappHelp');
      helpDiv.style.display = helpDiv.style.display === 'none' ? 'block' : 'none';
    }
    
    async function createHotel() {
      const name = document.getElementById('hotelName').value;
      const whatsapp = document.getElementById('whatsappNumber').value;
      const instanceId = document.getElementById('whatsappInstanceId').value;
      const apiKey = document.getElementById('whatsappApiKey').value;
      const resultDiv = document.getElementById('result');
      
      if (!name || !whatsapp) {
        showResult('Hotel name and WhatsApp number are required', 'error');
        return;
      }
      
      // WhatsApp credentials can be added later
      if (!instanceId || !apiKey) {
        if (!confirm('WhatsApp credentials not provided. You can add them later in the dashboard. Continue?')) {
          return;
        }
      }
      
      try {
        const response = await fetch('/api/hotels', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ 
            name, 
            whatsappNumber: whatsapp,
            whatsappInstanceId: instanceId || null,
            whatsappApiKey: apiKey || null
          })
        });
        
        const data = await response.json();
        
        if (data.success) {
          const hotel = data.hotel;
          let html = \`
            <div class="success">
              <strong>✅ Hotel created successfully!</strong>
            </div>
            <div class="credentials">
              <strong>Hotel ID:</strong> \${hotel.id}<br>
              <strong>Admin Username:</strong> \${hotel.adminUsername}<br>
              <strong>Admin Password:</strong> \${hotel.adminPassword}<br>
              <strong>WhatsApp Number:</strong> \${hotel.whatsappNumber}<br>
          \`;
          
          if (hotel.whatsappInstanceId && hotel.whatsappApiKey) {
            html += \`<strong>Instance ID:</strong> \${hotel.whatsappInstanceId}<br>\`;
            html += \`<strong>API Key:</strong> \${hotel.whatsappApiKey.substring(0, 20)}...<br>\`;
          } else {
            html += \`<strong>WhatsApp Status:</strong> <span style="color: orange;">Not Configured</span><br>\`;
            html += \`<em>Configure WhatsApp in the dashboard after login</em><br>\`;
          }
          
          html += \`
              <br>
              <strong>Login URL:</strong> <a href="\${hotel.loginUrl}" target="_blank">\${hotel.loginUrl}</a>
            </div>
            <p style="margin-top: 15px; color: #666;">
              <strong>Important:</strong> Save these credentials! The password cannot be recovered.
              Share the WhatsApp number with guests for ordering.
            </p>
          \`;
          
          resultDiv.innerHTML = html;
          resultDiv.style.display = 'block';
          
          // Clear form
          document.getElementById('hotelName').value = '';
          document.getElementById('whatsappInstanceId').value = '';
          document.getElementById('whatsappApiKey').value = '';
        } else {
          showResult(data.error || 'Failed to create hotel', 'error');
        }
      } catch (error) {
        console.error('Create hotel error:', error);
        showResult('Network error. Please try again.', 'error');
      }
    }
    
    function showResult(message, type) {
      const resultDiv = document.getElementById('result');
      resultDiv.innerHTML = \`
        <div class="\${type}">
          \${message}
        </div>
      \`;
      resultDiv.style.display = 'block';
    }
    
    // Enter key to submit
    document.addEventListener('keypress', function(e) {
      if (e.key === 'Enter') {
        createHotel();
      }
    });
  </script>
</body>
</html>`;
  
  res.send(createPage);
});

// ====== START SERVER ======
async function startServer() {
  // Initialize data
  await initializeData();
  
  app.listen(PORT, () => {
    console.log(`\n✅ Hotel Management System running on port ${PORT}`);
    console.log(`📊 Database: ${isConnected ? 'MongoDB' : 'File Storage (fallback)'}`);
    console.log(`🌐 Web Interface: http://localhost:${PORT}`);
    console.log(`📞 Webhook URL: http://localhost:${PORT}/webhook`);
    console.log(`🏨 Create Hotel: http://localhost:${PORT}/create-hotel.html`);
    console.log(`🔐 Admin Login: http://localhost:${PORT}/admin`);
    
    if (!isConnected) {
      console.log(`\n⚠️ WARNING: Using file storage as fallback. Set MONGODB_URI environment variable to use MongoDB.`);
      console.log(`   Example: MONGODB_URI=mongodb+srv://username:password@cluster.mongodb.net/hotel_management`);
    }
    
    // Show hotels if any
    console.log(`\n🏨 Registered Hotels: ${hotels.length}`);
    hotels.forEach(hotel => {
      const status = (hotel.whatsappApiKey && hotel.whatsappInstanceId) ? '✅' : '⚠️';
      console.log(`   ${status} ${hotel.name} (ID: ${hotel.id}, WhatsApp: ${hotel.whatsappNumber})`);
    });
    
    console.log(`\n✨ Multi-Hotel WhatsApp Features:\n`);
    console.log(`✅ Each hotel has its own WhatsApp instance ID and API key`);
    console.log(`✅ Webhook routes messages to correct hotel based on instance ID`);
    console.log(`✅ Guests message specific hotel numbers`);
    console.log(`✅ WhatsApp credentials can be added during or after hotel creation`);
    console.log(`✅ Admin sessions NEVER expire (only logout when clicked)`);
    console.log(`✅ Database: ${isConnected ? 'MongoDB (Persistent)' : 'File Storage (Fallback)'}`);
  });
}

// Start the server
startServer();