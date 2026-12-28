using System;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;

namespace Zhixingtai;

internal class ShotOverlay : Form
{
	private Point start;

	private Point end;

	private bool dragging;

	public Bitmap Shot;

	public bool Cancelled = true;

	public ShotOverlay()
	{
		FormBorderStyle = FormBorderStyle.None;
		StartPosition = FormStartPosition.Manual;
		Bounds = SystemInformation.VirtualScreen;
		TopMost = true;
		ShowInTaskbar = false;
		BackColor = Color.Black;
		Opacity = 0.35;
		Cursor = Cursors.Cross;
		KeyPreview = true;
		DoubleBuffered = true;
		AutoScaleMode = AutoScaleMode.None;
	}

	protected override void OnShown(EventArgs e)
	{
		base.OnShown(e);
		Activate();
		Focus();
	}

	protected override void OnKeyDown(KeyEventArgs e)
	{
		if (e.KeyCode == Keys.Escape)
		{
			Cancelled = true;
			Close();
		}
		else
		{
			base.OnKeyDown(e);
		}
	}

	protected override void OnMouseDown(MouseEventArgs e)
	{
		if (e.Button == MouseButtons.Left)
		{
			start = e.Location;
			end = e.Location;
			dragging = true;
			Invalidate();
		}
		base.OnMouseDown(e);
	}

	protected override void OnMouseMove(MouseEventArgs e)
	{
		if (dragging)
		{
			end = e.Location;
			Invalidate();
		}
		base.OnMouseMove(e);
	}

	protected override void OnMouseUp(MouseEventArgs e)
	{
		if (!dragging || e.Button != MouseButtons.Left)
		{
			return;
		}
		dragging = false;
		end = e.Location;
		Rectangle rectangle = new Rectangle(Math.Min(start.X, end.X), Math.Min(start.Y, end.Y), Math.Abs(start.X - end.X), Math.Abs(start.Y - end.Y));
		if (rectangle.Width < 8 || rectangle.Height < 8)
		{
			rectangle = new Rectangle(0, 0, Bounds.Width, Bounds.Height);
		}
		Hide();
		Application.DoEvents();
		Thread.Sleep(120);
		try
		{
			Bitmap bitmap = new Bitmap(rectangle.Width, rectangle.Height);
			using (Graphics graphics = Graphics.FromImage(bitmap))
			{
				graphics.CopyFromScreen(Bounds.Left + rectangle.Left, Bounds.Top + rectangle.Top, 0, 0, rectangle.Size);
			}
			Shot = bitmap;
			Cancelled = false;
		}
		catch
		{
		}
		Close();
	}

	protected override void OnPaint(PaintEventArgs e)
	{
		base.OnPaint(e);
		if (dragging)
		{
			Rectangle rect = new Rectangle(Math.Min(start.X, end.X), Math.Min(start.Y, end.Y), Math.Abs(start.X - end.X), Math.Abs(start.Y - end.Y));
			using Pen pen = new Pen(Color.FromArgb(255, 120, 170, 255), 2f);
			e.Graphics.DrawRectangle(pen, rect);
		}
		string s = "拖动框选要读的区域 · 不拖直接单击=整屏 · Esc 取消";
		using Font font = new Font("Microsoft YaHei", 14f, FontStyle.Bold);
		using Brush brush = new SolidBrush(Color.FromArgb(220, 18, 18, 22));
		using Brush brush2 = new SolidBrush(Color.White);
		SizeF sizeF = e.Graphics.MeasureString(s, font);
		float num = Math.Max(10f, ((float)Bounds.Width - sizeF.Width) / 2f);
		e.Graphics.FillRectangle(brush, num - 14f, 18f, sizeF.Width + 28f, sizeF.Height + 14f);
		e.Graphics.DrawString(s, font, brush2, num, 24f);
	}
}
