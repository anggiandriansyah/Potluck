import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import Svg, { G, Path, Polygon, Circle, Text as SvgText } from "react-native-svg";
import { WebView } from "react-native-webview";

const VALID_PIN = "123457";
const WA_GROUP_URL = "https://chat.whatsapp.com/GANTI-DENGAN-LINK-GRUP-WA";
const STORY_URL = "https://potluck-anggiandriansyah.vercel.app/story.html?embed=1";

const SUPABASE_URL = "https://bpyamvvupkqffbymnnfx.supabase.co";
const SUPABASE_KEY = "sb_publishable_cw28tOZ-eqxxshtNtYjnjg_Re67RX-r";
const SB_HEADERS = {
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
  "Content-Type": "application/json",
};

const STORAGE_DEVICE_KEY = "potloki-device-id";
const STORAGE_MY_RECORD_KEY = "potloki-my-record-v1";

const DEFAULT_CATEGORIES = [
  { id: "karbo", name: "Karbohidrat", count: 3, color: "#0f766e" },
  { id: "lauk", name: "Lauk Utama", count: 8, color: "#c2410c" },
  { id: "camilan", name: "Camilan", count: 3, color: "#b45309" },
  { id: "dessert", name: "Dessert & Buah", count: 3, color: "#9f1239" },
  { id: "minuman", name: "Minuman", count: 2, color: "#64748b" },
];

function buildInterleavedSlots(catList) {
  const groups = catList
    .map((c) => ({ catId: c.id, count: Math.max(0, Number(c.count) || 0) }))
    .filter((g) => g.count > 0)
    .sort((a, b) => b.count - a.count);

  const total = groups.reduce((sum, g) => sum + g.count, 0);
  const res = new Array(total);
  const order = [];
  for (let i = 0; i < total; i += 2) order.push(i);
  for (let i = 1; i < total; i += 2) order.push(i);

  let cursor = 0;
  groups.forEach((g) => {
    for (let k = 0; k < g.count; k += 1) {
      res[order[cursor]] = g.catId;
      cursor += 1;
    }
  });
  return res;
}

function computeRemainingSlots(cats, assignments) {
  const used = {};
  assignments.forEach((a) => {
    used[a.categoryId] = (used[a.categoryId] || 0) + 1;
  });
  return buildInterleavedSlots(
    cats.map((c) => ({ id: c.id, count: Math.max(0, c.count - (used[c.id] || 0)) }))
  );
}

function contrastingTextColor(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return "#ffffff";
  const rgb = [1, 3, 5].map((i) => {
    const s = parseInt(hex.slice(i, i + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.0556 ? "#ffffff" : "#141210";
}

function formatTimeNow() {
  const d = new Date();
  const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeSlice(cx, cy, r, startAngle, endAngle) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? "0" : "1";
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y} Z`;
}

function PotlokiApp() {
  const systemScheme = useColorScheme();
  const [isDark, setIsDark] = useState(systemScheme === "dark");

  const theme = useMemo(
    () =>
      isDark
        ? {
            bg: "#141210",
            surface: "#1e1b18",
            surfaceAlt: "#27231f",
            border: "#3d3730",
            text: "#f5f2ec",
            muted: "#c2bab0",
            accent: "#fb923c",
            accentFg: "#141210",
            errorBg: "#3b1212",
            errorBorder: "#f87171",
            errorText: "#fecaca",
            successBg: "#0c2e22",
            successBorder: "#34d399",
            successText: "#a7f3d0",
          }
        : {
            bg: "#faf8f5",
            surface: "#ffffff",
            surfaceAlt: "#f3efe8",
            border: "#dcd5c9",
            text: "#1c1917",
            muted: "#57534e",
            accent: "#c2410c",
            accentFg: "#ffffff",
            errorBg: "#fef2f2",
            errorBorder: "#dc2626",
            errorText: "#991b1b",
            successBg: "#ecfdf5",
            successBorder: "#059669",
            successText: "#065f46",
          },
    [isDark]
  );

  const [step, setStep] = useState("entry"); // entry | story | spin | users
  const [loading, setLoading] = useState(true);
  const [deviceId, setDeviceId] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [currentUserName, setCurrentUserName] = useState("");
  const [myRecord, setMyRecord] = useState(null);
  const [categories, setCategories] = useState(DEFAULT_CATEGORIES);
  const [slots, setSlots] = useState(() => buildInterleavedSlots(DEFAULT_CATEGORIES));
  const [assignments, setAssignments] = useState([]);
  const [storyDone, setStoryDone] = useState(false);
  const [isSpinning, setIsSpinning] = useState(false);
  const [winnerModalVisible, setWinnerModalVisible] = useState(false);
  const [waModalVisible, setWaModalVisible] = useState(false);
  const [toastMsg, setToastMsg] = useState("");

  const toastAnim = useRef(new Animated.Value(0)).current;
  const toastShake = useRef(new Animated.Value(0)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;
  const currentDegRef = useRef(0);

  const showToast = (msg) => {
    setToastMsg(msg);
    toastAnim.setValue(0);
    toastShake.setValue(0);
    Animated.sequence([
      Animated.timing(toastAnim, { toValue: 1, duration: 180, useNativeDriver: true }),
      Animated.sequence([
        Animated.timing(toastShake, { toValue: -10, duration: 60, useNativeDriver: true }),
        Animated.timing(toastShake, { toValue: 10, duration: 60, useNativeDriver: true }),
        Animated.timing(toastShake, { toValue: -6, duration: 60, useNativeDriver: true }),
        Animated.timing(toastShake, { toValue: 0, duration: 60, useNativeDriver: true }),
      ]),
      Animated.delay(1500),
      Animated.timing(toastAnim, { toValue: 0, duration: 220, useNativeDriver: true }),
    ]).start(() => setToastMsg(""));
  };

  const fetchSupabaseState = async (devId) => {
    try {
      const [catRes, asgRes] = await Promise.all([
        fetch(`${SUPABASE_URL}/rest/v1/potloki_categories?select=*&order=sort_order.asc`, { headers: SB_HEADERS }),
        fetch(`${SUPABASE_URL}/rest/v1/potloki_assignments?select=*&order=turn_number.asc`, { headers: SB_HEADERS }),
      ]);
      if (!catRes.ok || !asgRes.ok) throw new Error("fetch failed");
      const rawCats = await catRes.json();
      const rawAsg = await asgRes.json();
      const nextCats = rawCats.map((c) => ({
        id: c.id,
        name: c.name,
        count: Number(c.quota) || 0,
        color: c.color,
      }));
      const nextAsg = rawAsg.map((a) => ({
        turnNumber: a.turn_number,
        deviceId: a.device_id,
        name: a.name,
        categoryId: a.category_id,
        categoryName: a.category_name,
        categoryColor: a.category_color,
        spunAt: a.spun_at,
      }));
      setCategories(nextCats);
      setAssignments(nextAsg);
      setSlots(computeRemainingSlots(nextCats, nextAsg));
      const mine = nextAsg.find((a) => a.deviceId === devId);
      if (mine) {
        setMyRecord(mine);
        await AsyncStorage.setItem(STORAGE_MY_RECORD_KEY, JSON.stringify(mine));
      }
    } catch (_err) {
      // Keep local fallback state
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    (async () => {
      let id = await AsyncStorage.getItem(STORAGE_DEVICE_KEY);
      if (!id) {
        id = `mob-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        await AsyncStorage.setItem(STORAGE_DEVICE_KEY, id);
      }
      setDeviceId(id);
      const savedMine = await AsyncStorage.getItem(STORAGE_MY_RECORD_KEY);
      if (savedMine) {
        try {
          setMyRecord(JSON.parse(savedMine));
        } catch (_e) {}
      }
      await fetchSupabaseState(id);
    })();
  }, []);

  const handleEntrySubmit = async () => {
    const trimmedName = nameInput.trim();
    const trimmedPin = pinInput.trim();
    if (!trimmedName) {
      showToast("Nama wajib diisi terlebih dahulu.");
      return;
    }
    if (trimmedPin !== VALID_PIN) {
      showToast("PIN salah! Periksa kembali PIN acara.");
      return;
    }
    await fetchSupabaseState(deviceId);
    if (myRecord) {
      showToast("Perangkat ini sudah pernah spin (1x per perangkat).");
      return;
    }
    setCurrentUserName(trimmedName);
    setStoryDone(false);
    setStep("story");
  };

  const commitSpin = async (pickedIndex) => {
    const spunAt = formatTimeNow();
    const catId = slots[pickedIndex];
    const cat = categories.find((c) => c.id === catId) || { name: "Kategori", color: "#64748b" };
    let record = null;

    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/potloki_assignments`, {
        method: "POST",
        headers: { ...SB_HEADERS, Prefer: "return=representation" },
        body: JSON.stringify({
          turn_number: assignments.length + 1,
          device_id: deviceId,
          name: currentUserName,
          category_id: catId,
          category_name: cat.name,
          category_color: cat.color,
          spun_at: spunAt,
        }),
      });
      if (res.ok) {
        const rows = await res.json();
        if (rows[0]) {
          record = {
            turnNumber: rows[0].turn_number,
            deviceId: rows[0].device_id,
            name: rows[0].name,
            categoryId: rows[0].category_id,
            categoryName: rows[0].category_name,
            categoryColor: rows[0].category_color,
            spunAt: rows[0].spun_at,
          };
        }
      }
    } catch (_err) {
      // Offline fallback below
    }

    if (!record) {
      record = {
        turnNumber: assignments.length + 1,
        deviceId,
        name: currentUserName,
        categoryId: catId,
        categoryName: cat.name,
        categoryColor: cat.color,
        spunAt,
      };
    }

    setMyRecord(record);
    await AsyncStorage.setItem(STORAGE_MY_RECORD_KEY, JSON.stringify(record));
    await fetchSupabaseState(deviceId);
    setIsSpinning(false);
    setWinnerModalVisible(true);
  };

  const handleSpin = () => {
    if (isSpinning || myRecord || slots.length === 0) return;
    setIsSpinning(true);

    const n = slots.length;
    const sliceDeg = 360 / n;
    const targetIndex = Math.floor(Math.random() * n);
    // Align chosen slice with the 12 o'clock pointer (angle 0)
    const offset = sliceDeg * (0.25 + Math.random() * 0.5);
    const targetAngle = 360 - (targetIndex * sliceDeg + offset);
    const finalDeg = currentDegRef.current + 360 * 7 + ((targetAngle - (currentDegRef.current % 360) + 360) % 360);

    Animated.timing(spinAnim, {
      toValue: finalDeg,
      duration: 6500,
      easing: Easing.out(Easing.poly(5)),
      useNativeDriver: true,
    }).start(() => {
      currentDegRef.current = finalDeg % 360;
      spinAnim.setValue(currentDegRef.current);
      commitSpin(targetIndex);
    });
  };

  const rotateInterpolate = spinAnim.interpolate({
    inputRange: [0, 360],
    outputRange: ["0deg", "360deg"],
  });

  const groupedAssignments = useMemo(() => {
    const byCat = {};
    assignments.forEach((a) => {
      if (!byCat[a.categoryId]) byCat[a.categoryId] = [];
      byCat[a.categoryId].push(a);
    });
    return categories
      .filter((c) => byCat[c.id] && byCat[c.id].length > 0)
      .map((c) => ({ ...c, items: byCat[c.id] }));
  }, [assignments, categories]);

  const remainingMap = useMemo(() => {
    const m = {};
    categories.forEach((c) => {
      m[c.id] = 0;
    });
    slots.forEach((id) => {
      m[id] = (m[id] || 0) + 1;
    });
    return m;
  }, [categories, slots]);

  const storyInjectedBridge = `
    window.addEventListener('message', function(e) {
      if (e.data && e.data.type === 'POTLOKI_STORY_ENDED') {
        window.ReactNativeWebView && window.ReactNativeWebView.postMessage('POTLOKI_STORY_ENDED');
      }
    });
    true;
  `;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "right", "bottom", "left"]}>
      <StatusBar style={isDark ? "light" : "dark"} />

      {toastMsg ? (
        <Animated.View
          style={[
            styles.toast,
            {
              backgroundColor: theme.errorBg,
              borderColor: theme.errorBorder,
              opacity: toastAnim,
              transform: [{ translateX: toastShake }],
            },
          ]}
        >
          <Text style={[styles.toastText, { color: theme.errorText }]}>{toastMsg}</Text>
        </Animated.View>
      ) : null}

      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <View>
          <Text style={[styles.brandTitle, { color: theme.accent }]}>POTLOKI</Text>
          <Text style={[styles.brandSub, { color: theme.muted }]}>Potluck With Loki</Text>
        </View>
        <Pressable
          onPress={() => setIsDark((prev) => !prev)}
          style={[styles.headerBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <Text style={{ color: theme.text, fontSize: 12, fontWeight: "600" }}>
            {isDark ? "Mode Terang" : "Mode Gelap"}
          </Text>
        </Pressable>
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={theme.accent} />
              <Text style={{ color: theme.muted, marginTop: 12 }}>Memuat data POTLOKI...</Text>
            </View>
          ) : null}

          {!loading && step === "entry" ? (
            <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.heading, { color: theme.text }]}>Masuk Acara POTLOKI</Text>
              <Text style={[styles.desc, { color: theme.muted }]}>
                Masukkan nama kamu dan PIN acara untuk menonton story lalu memutar spinwheel.
              </Text>

              {myRecord ? (
                <View style={[styles.doneBanner, { backgroundColor: theme.successBg, borderColor: theme.successBorder }]}>
                  <Text style={{ color: theme.successText, fontWeight: "600", marginBottom: 10 }}>
                    Perangkat ini sudah spin: {myRecord.name} mendapat bagian {myRecord.categoryName}.
                  </Text>
                  <View style={styles.rowGap}>
                    <Pressable
                      onPress={() => {
                        fetchSupabaseState(deviceId);
                        setStep("users");
                      }}
                      style={[styles.btn, styles.btnFlex, { backgroundColor: theme.surface, borderColor: theme.border }]}
                    >
                      <Text style={{ color: theme.text, fontWeight: "600" }}>Lihat Peserta</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setWaModalVisible(true)}
                      style={[styles.btn, styles.btnFlex, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                    >
                      <Text style={{ color: theme.accentFg, fontWeight: "700" }}>Selesai</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <>
                  <Text style={[styles.label, { color: theme.text }]}>Masukkan Nama</Text>
                  <TextInput
                    value={nameInput}
                    onChangeText={setNameInput}
                    placeholder="Tulis nama panggilan kamu"
                    placeholderTextColor={theme.muted}
                    style={[styles.input, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]}
                  />
                  <Text style={[styles.label, { color: theme.text }]}>Masukkan PIN</Text>
                  <TextInput
                    value={pinInput}
                    onChangeText={setPinInput}
                    placeholder="Masukkan PIN"
                    placeholderTextColor={theme.muted}
                    keyboardType="number-pad"
                    maxLength={10}
                    style={[
                      styles.input,
                      styles.pinInput,
                      { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text },
                    ]}
                  />
                  <Pressable
                    onPress={handleEntrySubmit}
                    style={[styles.btn, { backgroundColor: theme.accent, borderColor: theme.accent, marginTop: 6 }]}
                  >
                    <Text style={{ color: theme.accentFg, fontWeight: "700" }}>Masuk</Text>
                  </Pressable>
                </>
              )}
            </View>
          ) : null}

          {!loading && step === "story" ? (
            <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.sectionTitle, { color: theme.text }]}>
                Halo, {currentUserName}! Tonton Story dulu ya
              </Text>
              <Text style={[styles.smallMuted, { color: theme.muted, marginBottom: 12 }]}>
                Tombol Lanjutkan aktif setelah video selesai ditonton (00:48).
              </Text>
              <View style={[styles.webviewBox, { borderColor: theme.border }]}>
                <WebView
                  source={{ uri: STORY_URL }}
                  injectedJavaScript={storyInjectedBridge}
                  onMessage={(event) => {
                    if (event.nativeEvent.data === "POTLOKI_STORY_ENDED") {
                      setStoryDone(true);
                    }
                  }}
                  javaScriptEnabled
                  mediaPlaybackRequiresUserAction={false}
                  style={{ flex: 1, backgroundColor: "#141210" }}
                />
              </View>
              <Pressable
                disabled={!storyDone}
                onPress={() => {
                  fetchSupabaseState(deviceId);
                  setStep("spin");
                }}
                style={[
                  styles.btn,
                  {
                    backgroundColor: theme.accent,
                    borderColor: theme.accent,
                    opacity: storyDone ? 1 : 0.45,
                    marginTop: 14,
                  },
                ]}
              >
                <Text style={{ color: theme.accentFg, fontWeight: "700" }}>
                  {storyDone ? "Lanjutkan ke Spinwheel" : "Tonton Story Sampai Habis"}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {!loading && step === "spin" ? (
            <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.sectionTitle, { color: theme.text, textAlign: "center" }]}>
                {myRecord
                  ? `Halo, ${myRecord.name}! Hasil kamu sudah tersimpan.`
                  : `Halo, ${currentUserName}! Putar roda sekali.`}
              </Text>

              <View style={styles.wheelContainer}>
                <Pressable onPress={handleSpin} disabled={isSpinning || Boolean(myRecord) || slots.length === 0}>
                  <Animated.View style={{ transform: [{ rotate: rotateInterpolate }] }}>
                    <Svg width={272} height={272} viewBox="0 0 272 272">
                      <G>
                        {slots.map((catId, idx) => {
                          const cat = categories.find((c) => c.id === catId) || { name: "Slot", color: "#64748b" };
                          const sliceDeg = 360 / slots.length;
                          const start = idx * sliceDeg;
                          const end = start + sliceDeg;
                          const mid = start + sliceDeg / 2;
                          const tx = polarToCartesian(136, 136, 92, mid);
                          return (
                            <G key={`${catId}-${idx}`}>
                              <Path
                                d={describeSlice(136, 136, 132, start, end)}
                                fill={cat.color}
                                stroke={theme.surface}
                                strokeWidth={1.5}
                              />
                              <SvgText
                                x={tx.x}
                                y={tx.y}
                                fill={contrastingTextColor(cat.color)}
                                fontSize={10}
                                fontWeight="700"
                                textAnchor="middle"
                                alignmentBaseline="middle"
                                transform={`rotate(${mid - 90} ${tx.x} ${tx.y})`}
                              >
                                {cat.name.length > 10 ? `${cat.name.slice(0, 9)}.` : cat.name}
                              </SvgText>
                            </G>
                          );
                        })}
                        <Circle cx={136} cy={136} r={20} fill={theme.surface} stroke={theme.border} strokeWidth={2} />
                        <SvgText x={136} y={137} fill={theme.text} fontSize={12} fontWeight="700" textAnchor="middle" alignmentBaseline="middle">
                          {slots.length}
                        </SvgText>
                      </G>
                    </Svg>
                  </Animated.View>
                </Pressable>
                <Svg width={24} height={18} viewBox="0 0 24 18" style={styles.pointerTop}>
                  <Polygon points="12,17 2,2 22,2" fill={theme.text} stroke={theme.surface} strokeWidth={2} />
                </Svg>
              </View>

              <View style={styles.catGrid}>
                {categories.map((c) => {
                  const left = remainingMap[c.id] || 0;
                  return (
                    <View
                      key={c.id}
                      style={[
                        styles.catChip,
                        { backgroundColor: theme.bg, borderColor: theme.border, opacity: left === 0 ? 0.5 : 1 },
                      ]}
                    >
                      <View style={[styles.swatch, { backgroundColor: c.color }]} />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.catChipText,
                          { color: theme.text, textDecorationLine: left === 0 ? "line-through" : "none" },
                        ]}
                      >
                        {c.name}
                      </Text>
                      <Text style={[styles.catChipCount, { color: theme.text }]}>
                        {left}/{c.count}
                      </Text>
                    </View>
                  );
                })}
              </View>

              {myRecord ? (
                <View style={styles.rowGap}>
                  <Pressable
                    onPress={() => {
                      fetchSupabaseState(deviceId);
                      setStep("users");
                    }}
                    style={[styles.btn, styles.btnFlex, { backgroundColor: theme.surface, borderColor: theme.border }]}
                  >
                    <Text style={{ color: theme.text, fontWeight: "600" }}>Lihat Peserta</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setWaModalVisible(true)}
                    style={[styles.btn, styles.btnFlex, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                  >
                    <Text style={{ color: theme.accentFg, fontWeight: "700" }}>Selesai</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  disabled={isSpinning || slots.length === 0}
                  onPress={handleSpin}
                  style={[
                    styles.btn,
                    { backgroundColor: theme.accent, borderColor: theme.accent, opacity: isSpinning ? 0.6 : 1 },
                  ]}
                >
                  <Text style={{ color: theme.accentFg, fontWeight: "700" }}>
                    {isSpinning ? "Memutar..." : "Putar Roda"}
                  </Text>
                </Pressable>
              )}
            </View>
          ) : null}

          {!loading && step === "users" ? (
            <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[styles.sectionTitle, { color: theme.text }]}>Peserta yang Sudah Spin</Text>
              <Text style={[styles.smallMuted, { color: theme.muted, marginBottom: 12 }]}>
                {assignments.length} dari {assignments.length + slots.length} peserta sudah tercatat.
              </Text>

              {groupedAssignments.length === 0 ? (
                <Text style={[styles.smallMuted, { color: theme.muted, textAlign: "center", paddingVertical: 20 }]}>
                  Belum ada peserta yang melakukan spin.
                </Text>
              ) : (
                groupedAssignments.map((group) => (
                  <View key={group.id} style={[styles.groupBox, { borderColor: theme.border }]}>
                    <View style={[styles.groupHeader, { backgroundColor: theme.surfaceAlt }]}>
                      <View style={[styles.swatch, { backgroundColor: group.color }]} />
                      <Text style={{ color: theme.text, fontWeight: "700", fontSize: 13 }}>
                        {group.name} ({group.items.length} orang)
                      </Text>
                    </View>
                    {group.items.map((item, idx) => (
                      <View key={item.deviceId} style={[styles.userRow, { borderTopColor: theme.border }]}>
                        <Text style={{ color: theme.muted, width: 28, fontSize: 12 }}>{idx + 1}.</Text>
                        <Text style={{ color: theme.text, flex: 1, fontWeight: "600" }}>
                          {item.name}
                          {item.deviceId === deviceId ? " (Kamu)" : ""}
                        </Text>
                        <Text style={{ color: theme.muted, fontSize: 12 }}>{item.spunAt}</Text>
                      </View>
                    ))}
                  </View>
                ))
              )}

              <View style={[styles.rowGap, { marginTop: 14 }]}>
                <Pressable
                  onPress={() => setStep(myRecord ? "spin" : "entry")}
                  style={[styles.btn, styles.btnFlex, { backgroundColor: theme.surface, borderColor: theme.border }]}
                >
                  <Text style={{ color: theme.text, fontWeight: "600" }}>Kembali</Text>
                </Pressable>
                <Pressable
                  onPress={() => setWaModalVisible(true)}
                  style={[styles.btn, styles.btnFlex, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                >
                  <Text style={{ color: theme.accentFg, fontWeight: "700" }}>Selesai</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Winner Modal */}
      <Modal visible={winnerModalVisible} transparent animationType="fade" onRequestClose={() => setWinnerModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={[styles.smallMuted, { color: theme.muted }]}>
              Hasil Spin POTLOKI ({myRecord ? myRecord.spunAt : ""})
            </Text>
            <Text style={[styles.modalTitle, { color: theme.text }]}>{myRecord ? myRecord.name : ""}</Text>
            <View style={[styles.modalPill, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
              <View style={[styles.swatch, { backgroundColor: myRecord ? myRecord.categoryColor : "#64748b" }]} />
              <Text style={{ color: theme.text, fontWeight: "700" }}>
                Bagian: {myRecord ? myRecord.categoryName : ""}
              </Text>
            </View>
            <Text style={[styles.smallMuted, { color: theme.muted, textAlign: "center", marginBottom: 16 }]}>
              Minimal Rp35.000, porsi sharing 6 sampai 8 orang. Hasil sudah terkunci 1x untuk perangkat ini.
            </Text>
            <View style={styles.rowGap}>
              <Pressable
                onPress={() => {
                  setWinnerModalVisible(false);
                  setStep("users");
                }}
                style={[styles.btn, styles.btnFlex, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <Text style={{ color: theme.text, fontWeight: "600" }}>Lihat Peserta</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setWinnerModalVisible(false);
                  setWaModalVisible(true);
                }}
                style={[styles.btn, styles.btnFlex, { backgroundColor: theme.accent, borderColor: theme.accent }]}
              >
                <Text style={{ color: theme.accentFg, fontWeight: "700" }}>Selesai</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* WhatsApp Group Modal */}
      <Modal visible={waModalVisible} transparent animationType="fade" onRequestClose={() => setWaModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={[styles.smallMuted, { color: theme.muted }]}>POTLOKI - POTLUCK WITH LOKI</Text>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Gabung Grup WhatsApp</Text>
            <Text style={[styles.smallMuted, { color: theme.muted, textAlign: "center", marginBottom: 12 }]}>
              Pilih Lanjutkan untuk membuka grup WhatsApp, atau Bagikan/Salin untuk menyimpan linknya.
            </Text>
            <View style={[styles.linkBox, { backgroundColor: theme.bg, borderColor: theme.border }]}>
              <Text selectable style={{ color: theme.text, fontSize: 12 }}>
                {WA_GROUP_URL}
              </Text>
            </View>
            <View style={styles.rowGap}>
              <Pressable
                onPress={() => Share.share({ message: WA_GROUP_URL })}
                style={[styles.btn, styles.btnFlex, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <Text style={{ color: theme.text, fontWeight: "600" }}>Salin / Bagikan</Text>
              </Pressable>
              <Pressable
                onPress={() => Linking.openURL(WA_GROUP_URL)}
                style={[styles.btn, styles.btnFlex, { backgroundColor: theme.accent, borderColor: theme.accent }]}
              >
                <Text style={{ color: theme.accentFg, fontWeight: "700" }}>Lanjutkan</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <PotlokiApp />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  brandTitle: { fontSize: 18, fontWeight: "800", letterSpacing: 1 },
  brandSub: { fontSize: 11 },
  headerBtn: { minHeight: 40, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, justifyContent: "center" },
  scrollContent: { padding: 16, paddingBottom: 32 },
  centerBox: { paddingVertical: 60, alignItems: "center" },
  card: { borderRadius: 12, borderWidth: 1, padding: 18 },
  heading: { fontSize: 22, fontWeight: "800", textAlign: "center", marginBottom: 6 },
  sectionTitle: { fontSize: 16, fontWeight: "700", marginBottom: 4 },
  desc: { fontSize: 13, textAlign: "center", marginBottom: 18 },
  smallMuted: { fontSize: 12 },
  label: { fontSize: 13, fontWeight: "600", marginBottom: 6 },
  input: {
    minHeight: 46,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    marginBottom: 14,
    fontSize: 15,
  },
  pinInput: { textAlign: "center", fontWeight: "700", letterSpacing: 4, fontSize: 18 },
  btn: {
    minHeight: 46,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  btnFlex: { flex: 1 },
  rowGap: { flexDirection: "row", gap: 10 },
  doneBanner: { borderRadius: 8, borderWidth: 1, padding: 12 },
  webviewBox: { height: 290, borderRadius: 8, borderWidth: 1, overflow: "hidden" },
  wheelContainer: { alignItems: "center", justifyContent: "center", marginVertical: 16, position: "relative" },
  pointerTop: { position: "absolute", top: -6 },
  catGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 16 },
  catChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    width: "48%",
  },
  catChipText: { flex: 1, fontSize: 12 },
  catChipCount: { fontSize: 12, fontWeight: "700" },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  groupBox: { borderRadius: 8, borderWidth: 1, overflow: "hidden", marginBottom: 10 },
  groupHeader: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  userRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: 1 },
  toast: {
    position: "absolute",
    top: 56,
    left: 16,
    right: 16,
    zIndex: 40,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 2,
    alignItems: "center",
  },
  toastText: { fontSize: 13, fontWeight: "700" },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(20, 18, 16, 0.58)",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: { width: "100%", maxWidth: 380, borderRadius: 12, borderWidth: 1, padding: 20, alignItems: "center" },
  modalTitle: { fontSize: 22, fontWeight: "800", marginVertical: 8, textAlign: "center" },
  modalPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 10,
  },
  linkBox: { width: "100%", padding: 10, borderRadius: 8, borderWidth: 1, marginBottom: 14 },
});
