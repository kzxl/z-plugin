/**
 * Z-Craft 4-State Component Scaffolder
 * Generates enterprise UI boilerplate satisfying R_UX_MATRIX (AS-12),
 * single-active-language copy (AS-11), and canonical Anti-Slop laws.
 */

function toComponentIdentifier(title) {
  const ascii = String(title || "FeatureComponent")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  const parts = ascii.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (parts.length === 0) return "FeatureComponent";
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("");
}

function resolveScaffoldLanguage(title, explicitLang) {
  if (explicitLang === "vi" || explicitLang === "en") return explicitLang;
  if (/[\u00C0-\u024F\u1E00-\u1EFF]/.test(String(title || ""))) return "vi";
  return "en";
}

function getDomainPreset(title, lang) {
  const t = String(title || "");
  const isVi = lang === "vi";

  if (/order|sales|đơn\s*hàng|bán\s*hàng/i.test(t)) {
    return isVi
      ? {
          subtitle: "Theo dõi và xử lý đơn đặt hàng theo thời gian thực",
          colCode: "Mã đơn",
          colName: "Khách hàng",
          colQty: "Giá trị",
          colStatus: "Trạng thái",
          statusLabels: { Ok: "Đã xác nhận", Warn: "Chờ duyệt", Bad: "Đã hủy" },
          rows: [
            { id: "1", code: "ORD-2026-041", name: "Công ty Cơ khí Minh Phát", quantity: 48500000, status: "Ok" },
            { id: "2", code: "ORD-2026-042", name: "Nhà phân phối Nam Long", quantity: 12400000, status: "Warn" },
            { id: "3", code: "ORD-2026-043", name: "Xưởng In Bao Bì Tân Tiến", quantity: 6200000, status: "Bad" }
          ],
          newItemName: "Đơn hàng khởi tạo mới",
          newItemCodePrefix: "ORD-2026-"
        }
      : {
          subtitle: "Real-time customer order tracking and fulfillment status",
          colCode: "Order ID",
          colName: "Customer",
          colQty: "Amount",
          colStatus: "Status",
          statusLabels: { Ok: "Confirmed", Warn: "Pending", Bad: "Cancelled" },
          rows: [
            { id: "1", code: "ORD-2026-041", name: "Northwind Industrial Supply", quantity: 14250, status: "Ok" },
            { id: "2", code: "ORD-2026-042", name: "Pacific Logistics Group", quantity: 3840, status: "Warn" },
            { id: "3", code: "ORD-2026-043", name: "Apex Packaging Corp", quantity: 1200, status: "Bad" }
          ],
          newItemName: "New Customer Order",
          newItemCodePrefix: "ORD-2026-"
        };
  }

  if (/finance|invoice|ledger|billing|payment|kế\s*toán|hóa\s*đơn|sổ/i.test(t) && !/stock|kho/i.test(t)) {
    return isVi
      ? {
          subtitle: "Quản lý chứng từ thanh toán và đối soát công nợ",
          colCode: "Số chứng từ",
          colName: "Diễn giải",
          colQty: "Số tiền",
          colStatus: "Trạng thái",
          statusLabels: { Ok: "Đã hạch toán", Warn: "Chờ đối soát", Bad: "Quá hạn" },
          rows: [
            { id: "1", code: "PAY-2026-891", name: "Thanh toán hợp đồng nguyên tắc Q1", quantity: 84000000, status: "Ok" },
            { id: "2", code: "PAY-2026-892", name: "Tạm ứng chi phí vận chuyển", quantity: 15200000, status: "Warn" },
            { id: "3", code: "PAY-2026-893", name: "Hóa đơn dịch vụ bảo trì", quantity: 9800000, status: "Bad" }
          ],
          newItemName: "Chứng từ mới khởi tạo",
          newItemCodePrefix: "PAY-2026-"
        }
      : {
          subtitle: "Ledger voucher tracking and payment reconciliation",
          colCode: "Voucher",
          colName: "Description",
          colQty: "Amount",
          colStatus: "Status",
          statusLabels: { Ok: "Posted", Warn: "Pending", Bad: "Overdue" },
          rows: [
            { id: "1", code: "PAY-2026-891", name: "Q1 Supplier Settlement", quantity: 24500, status: "Ok" },
            { id: "2", code: "PAY-2026-892", name: "Freight Clearing Advance", quantity: 4120, status: "Warn" },
            { id: "3", code: "PAY-2026-893", name: "Maintenance Service Invoice", quantity: 1850, status: "Bad" }
          ],
          newItemName: "New Ledger Entry",
          newItemCodePrefix: "PAY-2026-"
        };
  }

  if (/inventory|stock|warehouse|kho|tồn\s*kho|vật\s*tư/i.test(t)) {
    return isVi
      ? {
          subtitle: "Quản lý danh mục và số lượng tồn kho theo thời gian thực",
          colCode: "Mã vật tư",
          colName: "Tên vật tư",
          colQty: "Số lượng tồn",
          colStatus: "Trạng thái",
          statusLabels: { Ok: "Còn hàng", Warn: "Sắp hết", Bad: "Hết hàng" },
          rows: [
            { id: "1", code: "MAT-2026-001", name: "Thép hình chữ H 150x150", quantity: 125, status: "Ok" },
            { id: "2", code: "MAT-2026-002", name: "Tôn mạ kẽm độ dày 1.2mm", quantity: 12, status: "Warn" },
            { id: "3", code: "MAT-2026-003", name: "Ống inox 304 phi 60", quantity: 0, status: "Bad" }
          ],
          newItemName: "Vật tư mới khởi tạo",
          newItemCodePrefix: "MAT-2026-"
        }
      : {
          subtitle: "Real-time warehouse catalog and stock balance monitoring",
          colCode: "Item Code",
          colName: "Material Name",
          colQty: "On Hand",
          colStatus: "Status",
          statusLabels: { Ok: "In Stock", Warn: "Low Stock", Bad: "Out of Stock" },
          rows: [
            { id: "1", code: "MAT-2026-001", name: "H-Beam Steel 150x150", quantity: 125, status: "Ok" },
            { id: "2", code: "MAT-2026-002", name: "Galvanized Sheet 1.2mm", quantity: 12, status: "Warn" },
            { id: "3", code: "MAT-2026-003", name: "Stainless Pipe 304 DN50", quantity: 0, status: "Bad" }
          ],
          newItemName: "New Stock Item",
          newItemCodePrefix: "MAT-2026-"
        };
  }

  return isVi
    ? {
        subtitle: "Quản lý danh mục và trạng thái xử lý nghiệp vụ",
        colCode: "Mã mục",
        colName: "Tên hạng mục",
        colQty: "Số lượng",
        colStatus: "Trạng thái",
        statusLabels: { Ok: "Hoạt động", Warn: "Chờ xử lý", Bad: "Ngừng dùng" },
        rows: [
          { id: "1", code: "ENT-2026-001", name: "Hồ sơ nghiệp vụ chuẩn A", quantity: 48, status: "Ok" },
          { id: "2", code: "ENT-2026-002", name: "Hồ sơ kiểm tra định kỳ B", quantity: 9, status: "Warn" },
          { id: "3", code: "ENT-2026-003", name: "Hồ sơ lưu trữ cũ C", quantity: 0, status: "Bad" }
        ],
        newItemName: "Bản ghi mới khởi tạo",
        newItemCodePrefix: "ENT-2026-"
      }
    : {
        subtitle: "Operational record management and status tracking",
        colCode: "Code",
        colName: "Name",
        colQty: "Quantity",
        colStatus: "Status",
        statusLabels: { Ok: "Active", Warn: "Pending", Bad: "Archived" },
        rows: [
          { id: "1", code: "ENT-2026-001", name: "Standard Operation Record A", quantity: 48, status: "Ok" },
          { id: "2", code: "ENT-2026-002", name: "Scheduled Audit Entry B", quantity: 9, status: "Warn" },
          { id: "3", code: "ENT-2026-003", name: "Archived Reference Entry C", quantity: 0, status: "Bad" }
        ],
        newItemName: "New Record Entry",
        newItemCodePrefix: "ENT-2026-"
      };
}

function getCopy(lang) {
  if (lang === "vi") {
    return {
      locale: "vi-VN",
      states: { populated: "Dữ liệu", loading: "Đang tải", empty: "Trống", error: "Lỗi" },
      loadingLabel: "Đang tải danh sách",
      loadingText: "Đang tải dữ liệu...",
      emptyTitle: "Chưa có dữ liệu phù hợp",
      emptyBody: "Tạo mới bản ghi hoặc điều chỉnh bộ lọc tìm kiếm để hiển thị dữ liệu.",
      createBtn: "Thêm mới",
      errorTitle: "Không thể tải dữ liệu",
      errorMessage: "Không thể kết nối máy chủ dữ liệu. Kiểm tra mạng và thử lại.",
      retryBtn: "Thử lại",
      closeBtn: "Đóng",
      addedNotice: "Đã thêm mã"
    };
  }
  return {
    locale: "en-US",
    states: { populated: "Data", loading: "Loading", empty: "Empty", error: "Error" },
    loadingLabel: "Loading records",
    loadingText: "Loading records...",
    emptyTitle: "No matching records found",
    emptyBody: "Create a new record or clear active search filters to display items.",
    createBtn: "Create Record",
    errorTitle: "Unable to load data",
    errorMessage: "Unable to reach the data service. Check your connection and retry.",
    retryBtn: "Retry",
    closeBtn: "Dismiss",
    addedNotice: "Added record"
  };
}

export function scaffoldComponent(title = "InventoryManagement", options = {}) {
  const framework = (options.framework || "react").toLowerCase();
  const language = resolveScaffoldLanguage(title, options.language);
  const componentName = toComponentIdentifier(title);

  if (framework === "wpf" || framework === "xaml") {
    return scaffoldWpf(componentName, title, language);
  }

  if (framework === "winforms") {
    return scaffoldWinForms(componentName, title, language);
  }

  return scaffoldReact(componentName, title, language);
}

function scaffoldReact(name, title, lang) {
  const filename = `${name}.tsx`;
  const preset = getDomainPreset(title, lang);
  const copy = getCopy(lang);

  const code = `import React, { useState } from 'react';

export type UiState = 'populated' | 'loading' | 'empty' | 'error';

interface Item {
  id: string;
  code: string;
  name: string;
  quantity: number;
  status: 'Ok' | 'Warn' | 'Bad';
}

const STATUS_LABELS: Record<Item['status'], string> = {
  Ok: '${preset.statusLabels.Ok}',
  Warn: '${preset.statusLabels.Warn}',
  Bad: '${preset.statusLabels.Bad}',
};

const STATE_LABELS: Record<UiState, string> = {
  populated: '${copy.states.populated}',
  loading: '${copy.states.loading}',
  empty: '${copy.states.empty}',
  error: '${copy.states.error}',
};

const INITIAL_ITEMS: Item[] = ${JSON.stringify(preset.rows, null, 2)};

export function ${name}() {
  const [state, setState] = useState<UiState>('populated');
  const [items, setItems] = useState<Item[]>(INITIAL_ITEMS);
  const [notice, setNotice] = useState<string>('');
  const [errorMessage] = useState<string>('${copy.errorMessage}');

  const handleRetry = () => {
    setState('loading');
    setTimeout(() => {
      setItems(INITIAL_ITEMS);
      setState('populated');
    }, 300);
  };

  const handleCreateNew = () => {
    const nextIdx = items.length + 1;
    const nextItem: Item = {
      id: String(nextIdx),
      code: \`${preset.newItemCodePrefix}\${String(nextIdx).padStart(3, '0')}\`,
      name: '${preset.newItemName}',
      quantity: 10,
      status: 'Ok',
    };
    setItems((prev) => [...prev, nextItem]);
    setState('populated');
    setNotice(\`${copy.addedNotice} \${nextItem.code}.\`);
  };

  return (
    <div className="w-full bg-surface border border-border rounded-lg p-4 font-sans text-foreground">
      <div className="flex items-center justify-between border-b border-border pb-3 mb-4">
        <div>
          <h2 className="text-base font-semibold text-foreground tracking-tight">${title}</h2>
          <p className="text-xs text-muted-foreground mt-0.5">${preset.subtitle}</p>
        </div>
        <div className="flex items-center gap-1 bg-muted p-1 rounded-md border border-border text-xs">
          {(['populated', 'loading', 'empty', 'error'] as UiState[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setState(s)}
              className={\`px-2.5 py-1 rounded text-xs font-medium transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary \${
                state === s ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
              }\`}
            >
              {STATE_LABELS[s]}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div role="status" className="mb-3 px-3 py-2 rounded-md border border-border bg-elevated text-xs text-foreground flex items-center justify-between">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice('')}
            className="text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
          >
            ${copy.closeBtn}
          </button>
        </div>
      )}

      {state === 'loading' && (
        <div className="space-y-2 py-1" aria-busy="true" aria-label="${copy.loadingLabel}">
          <div className="h-9 bg-muted rounded-sm w-full animate-pulse motion-reduce:animate-none" />
          <div className="h-9 bg-muted/70 rounded-sm w-full animate-pulse motion-reduce:animate-none" />
          <div className="h-9 bg-muted/50 rounded-sm w-full animate-pulse motion-reduce:animate-none" />
        </div>
      )}

      {state === 'empty' && (
        <div className="py-10 text-center border border-border rounded-md bg-elevated">
          <svg className="w-7 h-7 mx-auto text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M3 10h18" />
          </svg>
          <p className="mt-3 text-sm font-semibold text-foreground">${copy.emptyTitle}</p>
          <p className="mt-1 text-xs text-muted-foreground max-w-sm mx-auto">
            ${copy.emptyBody}
          </p>
          <div className="mt-4">
            <button
              type="button"
              onClick={handleCreateNew}
              className="inline-flex items-center px-3.5 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              ${copy.createBtn}
            </button>
          </div>
        </div>
      )}

      {state === 'error' && (
        <div role="alert" className="p-4 rounded-md bg-destructive/10 border border-destructive/25 text-destructive">
          <div className="flex items-start gap-3">
            <svg className="w-4 h-4 mt-0.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 8v5M12 16h.01" />
            </svg>
            <div className="flex-1">
              <h4 className="text-xs font-semibold">${copy.errorTitle}</h4>
              <p className="text-xs mt-0.5">{errorMessage}</p>
              <button
                type="button"
                onClick={handleRetry}
                className="mt-3 px-3 py-1.5 bg-destructive text-destructive-foreground text-xs font-semibold rounded-md hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                ${copy.retryBtn}
              </button>
            </div>
          </div>
        </div>
      )}

      {state === 'populated' && (
        <div className="overflow-x-auto border border-border rounded-md">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-elevated border-b border-border text-[11px] font-semibold text-muted-foreground uppercase">
                <th className="py-2 px-3">${preset.colCode}</th>
                <th className="py-2 px-3">${preset.colName}</th>
                <th className="py-2 px-3 text-right">${preset.colQty}</th>
                <th className="py-2 px-3 text-center">${preset.colStatus}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {items.map((item) => (
                <tr key={item.id} className="h-9 hover:bg-hover transition-colors duration-fast">
                  <td className="px-3 font-mono tabular-nums font-medium">{item.code}</td>
                  <td className="px-3 font-medium">{item.name}</td>
                  <td className="px-3 text-right font-mono tabular-nums font-semibold">{item.quantity.toLocaleString('${copy.locale}')}</td>
                  <td className="px-3 text-center">
                    <span
                      className={\`inline-block px-2 py-0.5 rounded-sm text-[11px] font-semibold border \${
                        item.status === 'Ok'
                          ? 'bg-success/15 text-success border-success/25'
                          : item.status === 'Warn'
                          ? 'bg-warning/15 text-warning border-warning/25'
                          : 'bg-destructive/15 text-destructive border-destructive/25'
                      }\`}
                    >
                      {STATUS_LABELS[item.status]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
`;
  return { filename, code, framework: "react", language: lang, states: ["populated", "loading", "empty", "error"] };
}

function scaffoldWpf(name, title, lang) {
  const filename = `${name}View.xaml`;
  const preset = getDomainPreset(title, lang);
  const copy = getCopy(lang);
  const code = `<UserControl x:Class="App.Views.${name}View"
             xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
             xmlns:d="http://schemas.microsoft.com/expression/blend/2008"
             mc:Ignorable="d"
             d:DesignHeight="450" d:DesignWidth="800">
    <Grid Background="{DynamicResource BrushBgCanvas}">
        <Grid.RowDefinitions>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="*"/>
        </Grid.RowDefinitions>

        <Border Grid.Row="0" Background="{DynamicResource BrushBgSurface}" BorderBrush="{DynamicResource BrushBorderDefault}" BorderThickness="0,0,0,1" Padding="16,12">
            <TextBlock Text="${title}" FontSize="16" FontWeight="SemiBold" Foreground="{DynamicResource BrushTextPrimary}"/>
        </Border>

        <Grid Grid.Row="1" Margin="16">
            <StackPanel Visibility="{Binding IsLoading, Converter={StaticResource BooleanToVisibilityConverter}}">
                <Border Height="28" Margin="0,0,0,6" CornerRadius="4" Background="{DynamicResource BrushBgElevated}"/>
                <Border Height="28" Margin="0,0,0,6" CornerRadius="4" Background="{DynamicResource BrushBgElevated}"/>
                <Border Height="28" Margin="0,0,0,6" CornerRadius="4" Background="{DynamicResource BrushBgElevated}"/>
                <TextBlock Text="${copy.loadingText}" Margin="0,4,0,0" FontSize="12" Foreground="{DynamicResource BrushTextSecondary}"/>
            </StackPanel>

            <Border VerticalAlignment="Top" Padding="16" CornerRadius="6"
                    Background="{DynamicResource BrushBgSurface}" BorderBrush="{DynamicResource BrushDangerFg}" BorderThickness="1"
                    Visibility="{Binding HasError, Converter={StaticResource BooleanToVisibilityConverter}}">
                <StackPanel>
                    <TextBlock Text="${copy.errorTitle}" FontSize="13" FontWeight="SemiBold" Foreground="{DynamicResource BrushDangerFg}"/>
                    <TextBlock Text="{Binding ErrorMessage}" Margin="0,4,0,12" FontSize="12" Foreground="{DynamicResource BrushTextSecondary}"/>
                    <Button Command="{Binding RetryCommand}" Content="${copy.retryBtn}" HorizontalAlignment="Left" Style="{DynamicResource StyleAccentButton}"/>
                </StackPanel>
            </Border>

            <StackPanel HorizontalAlignment="Center" VerticalAlignment="Center"
                        Visibility="{Binding IsEmpty, Converter={StaticResource BooleanToVisibilityConverter}}">
                <TextBlock Text="${copy.emptyTitle}" FontSize="13" FontWeight="SemiBold" Foreground="{DynamicResource BrushTextPrimary}" HorizontalAlignment="Center"/>
                <Button Command="{Binding CreateNewCommand}" Content="${copy.createBtn}" Margin="0,12,0,0" Style="{DynamicResource StyleAccentButton}"/>
            </StackPanel>

            <DataGrid ItemsSource="{Binding Items}" AutoGenerateColumns="False" IsReadOnly="True"
                      RowHeight="28" HeadersVisibility="Column" GridLinesVisibility="Horizontal"
                      HorizontalGridLinesBrush="{DynamicResource BrushBorderSubtle}"
                      Background="{DynamicResource BrushBgSurface}" BorderBrush="{DynamicResource BrushBorderDefault}"
                      Visibility="{Binding IsPopulated, Converter={StaticResource BooleanToVisibilityConverter}}">
                <DataGrid.Columns>
                    <DataGridTextColumn Header="${preset.colCode}" Binding="{Binding Code}" Width="120"/>
                    <DataGridTextColumn Header="${preset.colName}" Binding="{Binding Name}" Width="*"/>
                    <DataGridTextColumn Header="${preset.colQty}" Binding="{Binding Quantity}" Width="100"/>
                </DataGrid.Columns>
            </DataGrid>
        </Grid>
    </Grid>
</UserControl>
`;
  return { filename, code, framework: "wpf", language: lang, states: ["populated", "loading", "empty", "error"] };
}

function scaffoldWinForms(name, title, lang) {
  const filename = `${name}Control.cs`;
  const preset = getDomainPreset(title, lang);
  const firstRow = preset.rows[0];
  const code = `using System;
using System.Data;
using System.Threading.Tasks;
using System.Windows.Forms;
using DevExpress.XtraSplashScreen;

namespace App.Controls
{
    public partial class ${name}Control : DevExpress.XtraEditors.XtraUserControl
    {
        private IOverlaySplashScreenHandle _overlayHandle;

        public ${name}Control()
        {
            InitializeComponent();
        }

        public async Task LoadDataAsync()
        {
            ShowLoading();
            try
            {
                var data = await FetchDataFromServiceAsync();

                gridControl.BeginUpdate();
                try
                {
                    if (data == null || data.Rows.Count == 0)
                    {
                        gridControl.DataSource = null;
                        ShowEmptyState();
                    }
                    else
                    {
                        gridControl.DataSource = data;
                        ShowPopulatedState();
                    }
                }
                finally
                {
                    gridControl.EndUpdate();
                }
            }
            catch (Exception ex)
            {
                ShowErrorState(ex.Message);
            }
            finally
            {
                HideLoading();
            }
        }

        private void ShowLoading()
        {
            _overlayHandle = SplashScreenManager.ShowOverlayForm(this);
        }

        private void HideLoading()
        {
            if (_overlayHandle != null)
            {
                SplashScreenManager.CloseOverlayForm(_overlayHandle);
                _overlayHandle = null;
            }
        }

        private void ShowEmptyState()
        {
            pnlEmpty.Visible = true;
            pnlError.Visible = false;
            gridControl.Visible = false;
        }

        private void ShowErrorState(string message)
        {
            lblErrorMessage.Text = message;
            pnlError.Visible = true;
            pnlEmpty.Visible = false;
            gridControl.Visible = false;
        }

        private void ShowPopulatedState()
        {
            pnlError.Visible = false;
            pnlEmpty.Visible = false;
            gridControl.Visible = true;
        }

        private async Task<DataTable> FetchDataFromServiceAsync()
        {
            await Task.Delay(300);
            var dt = new DataTable();
            dt.Columns.Add("Code", typeof(string));
            dt.Columns.Add("Name", typeof(string));
            dt.Columns.Add("Quantity", typeof(decimal));
            dt.Rows.Add("${firstRow.code}", "${firstRow.name}", ${firstRow.quantity}m);
            return dt;
        }
    }
}
`;
  return { filename, code, framework: "winforms", language: lang, states: ["populated", "loading", "empty", "error"] };
}
