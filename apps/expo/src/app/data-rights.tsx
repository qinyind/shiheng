import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as ServerAPI from "../api/serverClient";
import { ConfirmModal } from "../components/ConfirmModal";
import { useMealStore, type SyncState } from "../store/mealStore";
import type { Colors } from "../theme/palettes";
import { font, radius, spacing } from "../theme/tokens";
import { useColors, useThemedStyles } from "../theme/useThemedStyles";

function syncStateLabel(syncState: SyncState): string {
  switch (syncState) {
    case "synced":
      return "已与服务器同步";
    case "syncing":
      return "正在同步…";
    case "dirty":
      return "有更改待同步";
    case "error":
      return "同步失败";
    default:
      return "仅保存在本机";
  }
}

// F0-08 数据权利：导出 JSON / 导入恢复 / 已配对设备 / 删除本机与服务端数据 /
// 清除 AI 缓存 / AI 用途与保留期披露。三种破坏性操作（断开/撤销/删除）各有独立确认。
// 断开连接在 server-setup.tsx（仅本地）；撤销在 /v1/devices/:id/revoke；删除走 /v1/data。

export default function DataRightsScreen() {
  const colors = useColors();
  const styles = useThemedStyles(dataRightsStyles);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const store = useMealStore();
  const serverURL = useMealStore((state) => state.serverURL);
  const syncState = useMealStore((state) => state.syncState);

  // 导出/导入反馈
  const [feedback, setFeedback] = useState<string | null>(null);
  const [importText, setImportText] = useState("");
  // 设备列表
  const [devices, setDevices] = useState<ServerAPI.ServerDevice[]>([]);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  // 破坏性确认与并发锁
  const [importConfirm, setImportConfirm] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [cacheConfirm, setCacheConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const paired = Boolean(serverURL);

  const refreshDevices = useCallback(async () => {
    if (!serverURL) return;
    setDeviceError(null);
    try {
      setDevices(await ServerAPI.listDevices(serverURL));
    } catch (error) {
      setDeviceError(error instanceof Error ? error.message : "无法获取设备列表");
    }
  }, [serverURL]);

  useEffect(() => {
    if (!paired) {
      setDevices([]);
      setDeviceError(null);
      return;
    }
    let active = true;
    setDeviceError(null);
    ServerAPI.listDevices(serverURL)
      .then((next) => {
        if (active) setDevices(next);
      })
      .catch((error) => {
        if (active) setDeviceError(error instanceof Error ? error.message : "无法获取设备列表");
      });
    return () => {
      active = false;
    };
  }, [paired, serverURL]);

  async function handleExport() {
    const json = store.exportJSON();
    if (Platform.OS === "web") {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "meal-meter-backup.json";
      anchor.click();
      const timer = setTimeout(() => URL.revokeObjectURL(url), 1000);
      (timer as unknown as { unref?: () => void })?.unref?.();
      setFeedback("已导出备份 (JSON)");
      return;
    }
    try {
      const result = await Share.share({ message: json, title: "meal-meter-backup.json" });
      if (result.action !== Share.dismissedAction) {
        setFeedback("已导出备份 (JSON)");
      }
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "导出失败");
    }
  }

  function handleImport() {
    if (busyRef.current) return;
    const result = store.importState(importText);
    setFeedback(result.ok ? "导入成功" : result.error ?? "导入失败");
  }

  async function handleDeleteAll() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await store.wipeAllData();
      setFeedback("已删除全部数据");
      router.back();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "删除失败");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function handleClearCache() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await ServerAPI.clearAiCache(serverURL);
      setFeedback(`已清除 ${result.analysesCleared} 条识别缓存`);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "清除缓存失败");
    } finally {
      setCacheConfirm(false);
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function handleRevoke(id: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await ServerAPI.revokeDevice(serverURL, id);
      setFeedback("已撤销设备");
      await refreshDevices();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "撤销失败");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.lg }]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.title}>数据与隐私</Text>
        <Text style={styles.subtitle}>你可以导出、恢复、查看或删除自己的数据。</Text>

        {feedback && (
          <View style={styles.feedback}>
            <Text style={styles.feedbackText}>{feedback}</Text>
          </View>
        )}

        {/* 导出 JSON */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>导出备份</Text>
          <Text style={styles.cardBody}>导出全部记录为 JSON 文件，可在任意设备重新导入。</Text>
          <Pressable style={styles.btn} onPress={() => { void handleExport(); }} accessibilityRole="button" accessibilityLabel="导出备份">
            <Text style={styles.btnText}>导出 JSON</Text>
          </Pressable>
        </View>

        {/* 导入恢复 */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>导入恢复</Text>
          <Text style={styles.cardBody}>粘贴之前导出的备份内容（JSON），将覆盖当前本地数据。</Text>
          <TextInput
            style={styles.textArea}
            multiline
            value={importText}
            onChangeText={setImportText}
            placeholder="粘贴备份 JSON…"
            placeholderTextColor={colors.muted}
            accessibilityLabel="导入内容"
          />
          <Pressable
            style={[styles.btn, (!importText || busy) && styles.btnDisabled]}
            disabled={!importText || busy}
            onPress={() => setImportConfirm(true)}
            accessibilityRole="button"
            accessibilityLabel="导入恢复"
            accessibilityState={{ disabled: !importText || busy }}
          >
            <Text style={styles.btnText}>导入</Text>
          </Pressable>
        </View>

        {/* 已配对设备 */}
        <View style={styles.card}>
          <View style={styles.cardRow}>
            <Text style={styles.cardTitle}>已配对设备</Text>
            {paired && (
              <Pressable onPress={() => { void refreshDevices(); }} disabled={busy} accessibilityRole="button" accessibilityLabel="刷新设备列表">
                <Text style={styles.cardLink}>刷新</Text>
              </Pressable>
            )}
          </View>
          {!paired ? (
            <Text style={styles.cardBody}>请先配对服务器查看设备。</Text>
          ) : (
            <>
              {deviceError && <Text style={styles.error}>{deviceError}</Text>}
              {devices.length === 0 ? (
                <Text style={styles.cardBody}>暂无已配对设备。</Text>
              ) : (
                devices.map((device) => (
                  <View key={device.id} style={styles.deviceRow}>
                    <View style={styles.deviceText}>
                      <Text style={styles.deviceName}>
                        {device.deviceName}
                        {device.current ? " · 当前设备" : ""}
                      </Text>
                      <Text style={styles.deviceMeta}>
                        创建 {device.createdAt}
                        {"\n"}
                        最近使用 {device.lastUsedAt}
                      </Text>
                    </View>
                    <Pressable
                      style={[styles.btnSmall, (device.current || busy) && styles.btnDisabled]}
                      disabled={device.current || busy}
                      onPress={() => { void handleRevoke(device.id); }}
                      accessibilityRole="button"
                      accessibilityLabel={`撤销设备 ${device.deviceName}`}
                      accessibilityState={{ disabled: device.current || busy }}
                    >
                      <Text style={styles.btnSmallText}>撤销</Text>
                    </Pressable>
                  </View>
                ))
              )}
            </>
          )}
        </View>

        {/* 删除本机与服务端数据 */}
        <View style={[styles.card, styles.cardDanger]}>
          <Text style={styles.cardTitleDanger}>删除本机与服务器数据</Text>
          <Text style={styles.cardBody}>删除本机全部记录、服务端存档并撤销所有设备令牌（含本机）。此操作不可恢复。{"\n"}同步状态：{syncStateLabel(syncState)}</Text>
          <Pressable
            style={[styles.btn, styles.btnDanger, busy && styles.btnDisabled]}
            disabled={busy}
            onPress={() => setDeleteConfirm(true)}
            accessibilityRole="button"
            accessibilityLabel="打开删除确认"
            accessibilityState={{ disabled: busy }}
          >
            <Text style={styles.btnDangerText}>删除全部数据</Text>
          </Pressable>
        </View>

        {/* 清除 AI 缓存 */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>清除 AI 识别缓存</Text>
          <Text style={styles.cardBody}>删除服务器保存的去标识化营养估算缓存。</Text>
          <Pressable
            style={[styles.btn, (!paired || busy) && styles.btnDisabled]}
            disabled={!paired || busy}
            onPress={() => setCacheConfirm(true)}
            accessibilityRole="button"
            accessibilityLabel="打开清除缓存确认"
            accessibilityState={{ disabled: !paired || busy }}
          >
            <Text style={styles.btnText}>清除缓存</Text>
          </Pressable>
        </View>

        {/* AI 用途与保留 */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>AI 用途与保留</Text>
          <Text style={styles.cardBody}>
            你提交的文字/照片仅用于本次识别，识别完成后即被丢弃；服务器只保存去标识化的营养估算结果用于去重缓存，可随时在此清除。
          </Text>
        </View>
      </ScrollView>
      </KeyboardAvoidingView>

      {/* 导入确认 */}
      <ConfirmModal
        visible={importConfirm}
        title="覆盖当前备份"
        body="导入将覆盖当前设备上的全部记录。是否继续？"
        confirmLabel="覆盖并导入"
        onCancel={() => setImportConfirm(false)}
        onConfirm={() => {
          setImportConfirm(false);
          handleImport();
        }}
      />

      {/* 删除确认 */}
      <ConfirmModal
        visible={deleteConfirm}
        title="删除全部数据"
        body="将删除本机全部记录、服务器存档，并撤销所有设备令牌（含本机），本机将回到未配对初始状态。此操作不可恢复。"
        confirmLabel="删除全部数据"
        danger
        onCancel={() => setDeleteConfirm(false)}
        onConfirm={() => {
          setDeleteConfirm(false);
          void handleDeleteAll();
        }}
      />

      {/* 清除缓存确认 */}
      <ConfirmModal
        visible={cacheConfirm}
        title="清除 AI 识别缓存"
        body="将清除服务器上的营养估算缓存（不影响本地记录）。"
        confirmLabel="清除缓存"
        danger
        onCancel={() => setCacheConfirm(false)}
        onConfirm={() => void handleClearCache()}
      />
    </>
  );
}

function dataRightsStyles(colors: Colors) {
  return {
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, gap: spacing.md },
  title: { fontSize: font.h2, fontWeight: "800", color: colors.ink, letterSpacing: -0.3 },
  subtitle: { fontSize: font.small, color: colors.muted },
  feedback: { backgroundColor: colors.successBg, borderWidth: 1, borderColor: colors.successBorder, borderRadius: radius.md, padding: spacing.md },
  feedbackText: { fontSize: font.small, color: colors.green, fontWeight: "700" },
  error: { fontSize: font.small, color: colors.red },
  card: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: spacing.lg, gap: spacing.sm },
  cardDanger: { borderColor: colors.red, backgroundColor: colors.dangerBg },
  cardRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  cardTitle: { fontSize: 15, fontWeight: "800", color: colors.ink },
  cardTitleDanger: { fontSize: 15, fontWeight: "800", color: colors.red },
  cardBody: { fontSize: font.small, color: colors.muted, lineHeight: 18 },
  cardLink: { fontSize: font.small, color: colors.green, fontWeight: "700" },
  btn: { backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
  btnDisabled: { opacity: 0.4 },
  btnText: { color: colors.white, fontSize: 14, fontWeight: "800" },
  btnDanger: { backgroundColor: colors.red },
  btnDangerText: { color: colors.white, fontSize: 14, fontWeight: "800" },
  textArea: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.field, padding: spacing.md, minHeight: 90, color: colors.ink, fontSize: font.small, textAlignVertical: "top" },
  deviceRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.xs },
  deviceText: { flex: 1, gap: 2 },
  deviceName: { fontSize: font.small, fontWeight: "700", color: colors.ink },
  deviceMeta: { fontSize: 11, color: colors.muted, lineHeight: 16 },
  btnSmall: { backgroundColor: colors.field, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 8 },
  btnSmallText: { color: colors.red, fontSize: 13, fontWeight: "700" },
  };
}
