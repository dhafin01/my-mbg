import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
} from "react-native";

import * as Notifications from "expo-notifications";
import Constants from "expo-constants";

import { supabase } from "./lib/supabase";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

type Role = "admin" | "siswa";
type Status = "Siap Diambil" | "Belum Siap";
type TransactionType = "Pengambilan" | "Pengembalian";

type Transaction = {
  id: number;
  type: TransactionType;
  quantity: number;
  className: string;
  time: string;
};

type Pickup = {
  id: number;
  quantity: number;
};

const INITIAL_CLASSES = [
  ...Array.from({ length: 12 }, (_, i) => `X-${i + 1}`),
  ...Array.from({ length: 12 }, (_, i) => `XI-${i + 1}`),
  ...Array.from({ length: 12 }, (_, i) => `XII-${i + 1}`),
];

export default function App() {

async function registerPushToken(classId: number) {
  console.log("REGISTER PUSH DIPANGGIL:", classId);

  try {
    if (!Constants.expoConfig?.extra?.eas?.projectId) {
      throw new Error("Project ID Expo belum dikonfigurasi.");
    }

    const permission = await Notifications.getPermissionsAsync();
    let finalStatus = permission.status;

    if (finalStatus !== "granted") {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }

    if (finalStatus !== "granted") {
      Alert.alert(
        "Izin notifikasi diperlukan",
        "Aktifkan izin notifikasi agar pengingat MBG bisa diterima."
      );
      return;
    }

    await Notifications.setNotificationChannelAsync("mbg-alerts", {
      name: "Notifikasi MBG",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      sound: "default",
    });

    const projectId = Constants.expoConfig.extra.eas.projectId;

    const tokenResult = await Notifications.getExpoPushTokenAsync({
      projectId,
    });

    const { data: userData, error: userError } =
      await supabase.auth.getUser();

    if (userError) throw userError;
    if (!userData.user) throw new Error("Sesi pengguna tidak ditemukan.");

    const { error } = await supabase
      .from("device_tokens")
      .upsert(
        {
          user_id: userData.user.id,
          class_id: classId,
          expo_push_token: tokenResult.data,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,expo_push_token" }
      );

    if (error) throw error;

    console.log("Perangkat berhasil didaftarkan.");
  } catch (error: unknown) {
    console.log("PUSH REGISTRATION ERROR:", error);

    Alert.alert(
      "Pendaftaran notifikasi gagal",
      error instanceof Error ? error.message : "Terjadi kesalahan."
    );
  }
}

  const [role, setRole] = useState<Role | null>(null);

  const [loginClass, setLoginClass] = useState("X-1");
  const [pin, setPin] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [authReady, setAuthReady] = useState(false);

  const [className, setClassName] = useState("X-1");
  const [selectedClass, setSelectedClass] = useState("X-1");

  const [status, setStatus] = useState<Record<string, Status>>(
    Object.fromEntries(
      INITIAL_CLASSES.map((item) => [item, "Belum Siap"])
    ) as Record<string, Status>
  );

  const [pickups, setPickups] = useState<Record<string, Pickup[]>>({});
  const [history, setHistory] = useState<Transaction[]>([]);
  const [quantity, setQuantity] = useState("");

const classes = INITIAL_CLASSES;

useEffect(() => {
  const createSession = async () => {
    try {
      const { data } = await supabase.auth.getSession();

      if (!data.session) {
        const { error } = await supabase.auth.signInAnonymously();
        if (error) throw error;
      }
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : "Gagal membuat sesi login.";

      Alert.alert("Koneksi gagal", message);
    } finally {
      setAuthReady(true);
    }
  };

  createSession();
}, []);

useEffect(() => {
  if (!role) return;

  const today = new Date();
  const statusDate = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0"),
  ].join("-");

  const classId =
    role === "siswa"
      ? INITIAL_CLASSES.indexOf(className) + 1
      : null;

  let active = true;

  const loadStatuses = async () => {
    let query = supabase
      .from("daily_status")
      .select("class_id, status, status_date")
      .eq("status_date", statusDate);

    if (classId !== null) {
      query = query.eq("class_id", classId);
    }

    const { data, error } = await query;

    if (error) {
      console.log("LOAD STATUS ERROR:", error);
      return;
    }

    if (!active || !data) return;

    setStatus((old) => {
      const updated = { ...old };

      data.forEach((item) => {
        const name = INITIAL_CLASSES[item.class_id - 1];

        if (name) {
          updated[name] =
            item.status === "siap_diambil"
              ? "Siap Diambil"
              : "Belum Siap";
        }
      });

      return updated;
    });
  };

  loadStatuses();

  let channel = supabase
    .channel(`daily-status-${role}-${classId ?? "all"}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "daily_status",
        ...(classId !== null
          ? { filter: `class_id=eq.${classId}` }
          : {}),
      },
      (payload) => {
        const item = payload.new as {
          class_id: number;
          status: string;
          status_date: string;
        };

        if (!item || item.status_date !== statusDate) return;

        const name = INITIAL_CLASSES[item.class_id - 1];

        if (!name) return;

        setStatus((old) => ({
          ...old,
          [name]:
            item.status === "siap_diambil"
              ? "Siap Diambil"
              : "Belum Siap",
        }));
      }
    )
    .subscribe();

  return () => {
    active = false;
    supabase.removeChannel(channel);
  };
}, [role, className]);


const handlePinLogin = async () => {
  if (!/^\d{8}$/.test(pin)) {
    Alert.alert("PIN tidak valid", "PIN harus terdiri dari 8 angka.");
    return;
  }

  if (!authReady) {
    Alert.alert("Tunggu sebentar", "Sesi login sedang disiapkan.");
    return;
  }

  setLoginLoading(true);

  try {
    let { data } = await supabase.auth.getSession();

    if (!data.session) {
      const { error: sessionError } =
        await supabase.auth.signInAnonymously();

      if (sessionError) throw sessionError;

      ({ data } = await supabase.auth.getSession());
    }

    const isAdmin = loginClass === "ADMIN";
    const classId = isAdmin
      ? null
      : INITIAL_CLASSES.indexOf(loginClass) + 1;

    const { data: result, error } =
      await supabase.functions.invoke("verify-pin", {
        body: {
          access_type: isAdmin ? "admin" : "class",
          class_id: classId,
          pin,
        },
      });

    if (error) {
      let detail = error.message;

      try {
        const response = await error.context.clone().text();
        detail = response || detail;
      } catch {
        // Gunakan pesan error awal.
      }

      throw new Error(detail);
    }

    if (result?.error) {
      throw new Error(result.error);
    }

    setRole(isAdmin ? "admin" : "siswa");

if (!isAdmin) {
  setClassName(loginClass);
  setSelectedClass(loginClass);

  if (classId !== null && classId > 0) {
    await registerPushToken(classId);
  }
} else {
  setSelectedClass("X-1");
}

    setPin("");
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Terjadi kesalahan login.";

    Alert.alert("Login gagal", message);
  } finally {
    setLoginLoading(false);
  }
};


  const outstanding = (name: string) =>
    (pickups[name] || []).reduce((sum, item) => sum + item.quantity, 0);

  const totalTaken = (name: string) =>
    history
      .filter(
        (item) =>
          item.className === name && item.type === "Pengambilan"
      )
      .reduce((sum, item) => sum + item.quantity, 0);

  const totalReturned = (name: string) =>
    history
      .filter(
        (item) =>
          item.className === name && item.type === "Pengembalian"
      )
      .reduce((sum, item) => sum + item.quantity, 0);

  const recordTransaction = (
    type: TransactionType,
    name: string,
    amount: number
  ) => {
    const transaction: Transaction = {
      id: Date.now(),
      type,
      quantity: amount,
      className: name,
      time: new Date().toLocaleString("id-ID"),
    };

    setHistory((old) => [transaction, ...old]);
  };


const changeStatus = async (name: string) => {
  const nextStatus =
    status[name] === "Siap Diambil"
      ? "Belum Siap"
      : "Siap Diambil";

  const classId = INITIAL_CLASSES.indexOf(name) + 1;

  try {
    const { data: userData, error: userError } =
      await supabase.auth.getUser();

    if (userError) throw userError;
    if (!userData.user) throw new Error("Sesi login tidak ditemukan.");

    const today = new Date();
    const statusDate = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");

    const { error } = await supabase
      .from("daily_status")
      .upsert(
        {
          class_id: classId,
          status: nextStatus === "Siap Diambil"
            ? "siap_diambil"
            : "belum_siap",
          status_date: statusDate,
          updated_by: userData.user.id,
        },
        { onConflict: "class_id,status_date" }
      );


if (error) throw error;

setStatus((old) => ({
  ...old,
  [name]: nextStatus,
}));

// Kirim notifikasi jika MBG sudah siap
if (nextStatus === "Siap Diambil") {
  const { data: notificationData, error: notificationError } =
    await supabase.functions.invoke("send-mbg-notification", {
      body: {
        class_id: classId,
        status: "siap_diambil",
      },
    });

  if (notificationError) {
    console.log("NOTIFICATION ERROR:", notificationError);
    Alert.alert(
      "Status berhasil, notifikasi gagal",
      notificationError.message
    );
    return;
  }

  console.log("NOTIFIKASI BERHASIL:", notificationData);
}

    Alert.alert("Berhasil", `Status ${name} berhasil diperbarui.`);
} catch (error: any) {
  console.log("STATUS ERROR:", error);

  Alert.alert(
    "Gagal mengubah status",
    error?.message ||
    error?.details ||
    JSON.stringify(error) ||
    "Terjadi kesalahan."
  );
}
};


  const takeOmpreng = () => {
    const amount = Number(quantity);
    const targetClass = role === "admin" ? selectedClass : className;

    if (!Number.isInteger(amount) || amount <= 0) {
      Alert.alert(
        "Jumlah tidak valid",
        "Masukkan bilangan bulat lebih dari 0."
      );
      return;
    }

    if (status[targetClass] !== "Siap Diambil") {
      Alert.alert(
        "Belum siap",
        "MBG untuk kelas ini belum siap diambil."
      );
      return;
    }

    setPickups((old) => ({
      ...old,
      [targetClass]: [
        ...(old[targetClass] || []),
        { id: Date.now(), quantity: amount },
      ],
    }));

    recordTransaction("Pengambilan", targetClass, amount);
    setQuantity("");
    Alert.alert("Berhasil", "Pengambilan berhasil dicatat.");
  };

  const returnOmpreng = () => {
    const amount = Number(quantity);
    const targetClass = role === "admin" ? selectedClass : className;
    const current = pickups[targetClass] || [];
    const total = outstanding(targetClass);

    if (!Number.isInteger(amount) || amount <= 0) {
      Alert.alert(
        "Jumlah tidak valid",
        "Masukkan bilangan bulat lebih dari 0."
      );
      return;
    }

    if (amount > total) {
      Alert.alert(
        "Pengembalian ditolak",
        `Jumlah yang belum dikembalikan hanya ${total}.`
      );
      return;
    }

    let remaining = amount;

    const updated = current
      .map((pickup) => {
        if (remaining <= 0) return pickup;

        const returned = Math.min(pickup.quantity, remaining);
        remaining -= returned;

        return {
          ...pickup,
          quantity: pickup.quantity - returned,
        };
      })
      .filter((pickup) => pickup.quantity > 0);

    setPickups((old) => ({
      ...old,
      [targetClass]: updated,
    }));

    recordTransaction("Pengembalian", targetClass, amount);
    setQuantity("");
    Alert.alert("Berhasil", "Pengembalian berhasil dicatat.");
  };

  const logout = async () => {
    setRole(null);
    setPin("");
    setQuantity("");

    try {
      await supabase.auth.signOut();
      await supabase.auth.signInAnonymously();
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Gagal mengatur sesi baru.";
      Alert.alert("Peringatan", message);
    }
  };

  const Button = ({
    label,
    onPress,
    color = "#2563eb",
    disabled = false,
  }: {
    label: string;
    onPress: () => void;
    color?: string;
    disabled?: boolean;
  }) => (
    <TouchableOpacity
      style={[
        styles.button,
        { backgroundColor: color },
        disabled && styles.disabledButton,
      ]}
      onPress={onPress}
      disabled={disabled}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </TouchableOpacity>
  );

  if (!role) {
    return (
      <View style={styles.container}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <View style={styles.loginHeader}>
            <Text style={styles.logo}>my MBG</Text>
            <Text style={styles.subtitle}>
              Sistem Pengelolaan Ompreng Sekolah
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>Login MyMBG</Text>

            <Text style={styles.label}>Pilih jenis akun</Text>

            <View style={styles.roleButtons}>
              <TouchableOpacity
                style={[
                  styles.roleButton,
                  loginClass === "ADMIN" && styles.activeRoleButton,
                ]}
                onPress={() => setLoginClass("ADMIN")}
              >
                <Text
                  style={[
                    styles.roleButtonText,
                    loginClass === "ADMIN" && styles.activeRoleButtonText,
                  ]}
                >
                  Admin / Guru Piket
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.roleButton,
                  loginClass !== "ADMIN" && styles.activeRoleButton,
                ]}
                onPress={() => {
                  if (loginClass === "ADMIN") setLoginClass("X-1");
                }}
              >
                <Text
                  style={[
                    styles.roleButtonText,
                    loginClass !== "ADMIN" && styles.activeRoleButtonText,
                  ]}
                >
                  Siswa / Ketua Kelas
                </Text>
              </TouchableOpacity>
            </View>

            {loginClass !== "ADMIN" && (
              <>
                <Text style={styles.label}>Pilih kelas</Text>

                <View style={styles.classList}>
                  {classes.map((item) => (
                    <TouchableOpacity
                      key={item}
                      onPress={() => setLoginClass(item)}
                      style={[
                        styles.classButton,
                        loginClass === item && styles.activeClass,
                      ]}
                    >
                      <Text
                        style={[
                          styles.classText,
                          loginClass === item && styles.activeClassText,
                        ]}
                      >
                        {item}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            )}

            <Text style={styles.label}>PIN 8 angka</Text>

            <TextInput
              style={styles.input}
              keyboardType="number-pad"
              maxLength={8}
              secureTextEntry
              value={pin}
              onChangeText={setPin}
              placeholder="Masukkan PIN"
            />

            <Button
              label={
                !authReady
                  ? "Menyiapkan sesi..."
                  : loginLoading
                    ? "Memproses..."
                    : "Masuk"
              }
              onPress={handlePinLogin}
              disabled={!authReady || loginLoading}
            />

            <Text style={styles.note}>
              Gunakan PIN yang diberikan oleh pihak sekolah.
            </Text>
          </View>
        </ScrollView>
      </View>
    );
  }

  const visibleClass = role === "admin" ? selectedClass : className;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.logo}>my MBG</Text>
          <Text style={styles.subtitle}>
            {role === "admin" ? "Panel Admin" : `Kelas ${className}`}
          </Text>
        </View>

        <TouchableOpacity onPress={logout}>
          <Text style={styles.logout}>Keluar</Text>
        </TouchableOpacity>
      </View>

      <ScrollView>
        {role === "admin" && (
          <View style={styles.card}>
            <Text style={styles.heading}>Pilih Kelas</Text>

            <View style={styles.classList}>
              {classes.map((item) => (
                <TouchableOpacity
                  key={item}
                  onPress={() => setSelectedClass(item)}
                  style={[
                    styles.classButton,
                    selectedClass === item && styles.activeClass,
                  ]}
                >
                  <Text
                    style={[
                      styles.classText,
                      selectedClass === item && styles.activeClassText,
                    ]}
                  >
                    {item}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.heading}>Status MBG</Text>

          <Text
            style={[
              styles.status,
              {
                color:
                  status[visibleClass] === "Siap Diambil"
                    ? "#059669"
                    : "#dc2626",
              },
            ]}
          >
            {status[visibleClass]}
          </Text>

          {role === "admin" && (
            <Button
              label="Ubah Status"
              onPress={() => changeStatus(selectedClass)}
            />
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.heading}>
            Data Ompreng - {visibleClass}
          </Text>

          <View style={styles.stats}>
            <View style={styles.statBox}>
              <Text style={styles.statNumber}>
                {totalTaken(visibleClass)}
              </Text>
              <Text style={styles.statLabel}>Diambil</Text>
            </View>

            <View style={styles.statBox}>
              <Text style={styles.statNumber}>
                {totalReturned(visibleClass)}
              </Text>
              <Text style={styles.statLabel}>Dikembalikan</Text>
            </View>

            <View style={styles.statBox}>
              <Text style={styles.statNumber}>
                {outstanding(visibleClass)}
              </Text>
              <Text style={styles.statLabel}>Belum Kembali</Text>
            </View>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.heading}>Transaksi Ompreng</Text>

          <TextInput
            style={styles.input}
            keyboardType="number-pad"
            placeholder="Masukkan jumlah ompreng"
            value={quantity}
            onChangeText={setQuantity}
          />

          <Button
            label="Catat Pengambilan"
            onPress={takeOmpreng}
          />

          <Button
            label="Catat Pengembalian"
            color="#059669"
            onPress={returnOmpreng}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.heading}>Riwayat Transaksi</Text>

          {history.filter(
            (item) => item.className === visibleClass
          ).length === 0 ? (
            <Text style={styles.note}>Belum ada transaksi.</Text>
          ) : (
            history
              .filter((item) => item.className === visibleClass)
              .map((item) => (
                <View key={item.id} style={styles.historyItem}>
                  <View>
                    <Text style={styles.historyTitle}>
                      {item.type} - {item.className}
                    </Text>
                    <Text style={styles.note}>{item.time}</Text>
                  </View>

                  <Text style={styles.historyQuantity}>
                    {item.quantity} buah
                  </Text>
                </View>
              ))
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#f1f5f9",
    paddingTop: 55,
    paddingHorizontal: 18,
  },
  loginHeader: {
    alignItems: "center",
    marginTop: 35,
    marginBottom: 25,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 18,
  },
  logo: {
    fontSize: 30,
    fontWeight: "bold",
    color: "#2563eb",
  },
  subtitle: {
    color: "#64748b",
    marginTop: 3,
  },
  logout: {
    color: "#dc2626",
    fontWeight: "bold",
  },
  card: {
    backgroundColor: "#fff",
    padding: 17,
    borderRadius: 14,
    marginBottom: 14,
  },
  heading: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#1e293b",
    marginBottom: 13,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
    color: "#334155",
    marginTop: 12,
    marginBottom: 8,
  },
  button: {
    padding: 14,
    borderRadius: 9,
    alignItems: "center",
    marginTop: 9,
  },
  disabledButton: {
    opacity: 0.5,
  },
  buttonText: {
    color: "#fff",
    fontWeight: "bold",
  },
  roleButtons: {
    gap: 8,
  },
  roleButton: {
    padding: 13,
    borderRadius: 9,
    backgroundColor: "#e2e8f0",
    alignItems: "center",
  },
  activeRoleButton: {
    backgroundColor: "#2563eb",
  },
  roleButtonText: {
    color: "#334155",
    fontWeight: "600",
  },
  activeRoleButtonText: {
    color: "#fff",
  },
  note: {
    fontSize: 12,
    color: "#64748b",
    marginTop: 7,
  },
  status: {
    fontSize: 20,
    fontWeight: "bold",
    marginBottom: 5,
  },
  classList: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  classButton: {
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: "#e2e8f0",
  },
  activeClass: {
    backgroundColor: "#2563eb",
  },
  classText: {
    color: "#334155",
    fontWeight: "600",
  },
  activeClassText: {
    color: "#fff",
  },
  stats: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 7,
  },
  statBox: {
    flex: 1,
    backgroundColor: "#eff6ff",
    padding: 10,
    borderRadius: 9,
    alignItems: "center",
  },
  statNumber: {
    fontSize: 21,
    fontWeight: "bold",
    color: "#2563eb",
  },
  statLabel: {
    fontSize: 11,
    color: "#64748b",
    textAlign: "center",
  },
  input: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    padding: 13,
    borderRadius: 9,
    marginTop: 5,
  },
  historyItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    paddingVertical: 12,
  },
  historyTitle: {
    fontWeight: "600",
    color: "#334155",
  },
  historyQuantity: {
    fontWeight: "bold",
    color: "#2563eb",
  },
});